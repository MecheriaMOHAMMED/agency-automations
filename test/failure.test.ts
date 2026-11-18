// Phase 4 gate: failure scenarios F1 to F4 (DEMO_DATA section 7), all-clear honesty, and the CLI usage check.
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DID_NOT_RUN } from '../src/digest/text.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { check, closeStore, extendData, failingSource, itemFor, seededStore } from './runner-helpers.js';

const OTHER_HEADLINES = [
  'CPA $112 over 5 days (limit $70, spend $560)',
  'CTR 0.35% over 7 days (floor 0.60%)',
  'Spent $420 yesterday (cap $300)',
  'On pace for $11,',
];

describe('failure honesty', () => {
  let store: PostgresStore;
  beforeEach(async () => {
    store = await seededStore();
  });
  afterEach(() => closeStore(store));

  it('the demo date gives the expected header and footer', async () => {
    const { text, result } = await check(store, '2026-11-16');
    expect(text.startsWith('Morning check · 5 accounts · 5 alerts across 4 accounts\n')).toBe(true);
    expect(text).toContain('\n1 account clear.\n');
    expect(text.trimEnd().endsWith('Sample data')).toBe(true);
    expect(result.run).toMatchObject({ status: 'ok', clientsChecked: 5, clientsFailed: 0 });
  });

  it('F1: one client fails: names it first, lists the other alerts, never says all clear', async () => {
    const { text, result } = await check(store, '2026-11-16', failingSource(store, ['peak-gyms']));
    expect(text.startsWith('Could not check: Peak Gyms.\n')).toBe(true);
    for (const h of OTHER_HEADLINES) expect(text).toContain(h);
    expect(text).not.toContain('Active, no spend');
    expect(text).not.toContain('all clear');
    expect(text).toContain('Morning check · 4 accounts · 4 alerts across 3 accounts');
    expect(result.run).toMatchObject({ status: 'partial', clientsChecked: 4, clientsFailed: 1 });
    const events = await store.listRunEvents(result.run.id);
    expect(events).toContainEqual(expect.objectContaining({ level: 'error', message: 'Could not check Peak Gyms' }));
  });

  it('F1: a failed client on a date where the rest is clean still never says all clear', async () => {
    const { text } = await check(store, '2026-10-10', failingSource(store, ['ledger']));
    expect(text.startsWith('Could not check: Ledger & Co.\n')).toBe(true);
    expect(text).not.toContain('all clear');
    expect(text).toContain('Morning check · 4 accounts · 0 alerts\n');
  });

  it("F1: a failed client's open alerts are not aged towards resolved", async () => {
    await extendData(store, '2026-11-16', '2026-11-20');
    const id = itemFor(await check(store, '2026-11-16'), 'pg-1', 'no_delivery')!.alert.id;
    await check(store, '2026-11-17', failingSource(store, ['peak-gyms']));
    await check(store, '2026-11-18', failingSource(store, ['peak-gyms']));
    expect(await store.getAlert(id)).toMatchObject({ status: 'open', cleanDays: 0 });
  });

  it('F2: every client fails: exactly the did-not-run wording, nothing else', async () => {
    const { text, result } = await check(store, '2026-11-16', failingSource(store, 'all'));
    expect(text).toBe(`${DID_NOT_RUN}\n\nSample data\n`);
    expect(result.run).toMatchObject({ status: 'failed', clientsChecked: 0, clientsFailed: 5 });
    expect(await store.listLiveAlerts()).toEqual([]);
  });

  it('F2: the client list itself cannot be read: same wording', async () => {
    const source = {
      ...failingSource(store, []),
      listClients: async () => {
        throw new Error('connection refused');
      },
    };
    const { text, result } = await check(store, '2026-11-16', source);
    expect(text).toBe(`${DID_NOT_RUN}\n\nSample data\n`);
    expect(result.run.status).toBe('failed');
    expect((await store.listRunEvents(result.run.id))[0]).toMatchObject({ level: 'error', message: 'Could not list accounts' });
  });

  it('F3: a client with no rows for yesterday and no error is reported as no data and counted failed', async () => {
    await store.db.query(`DELETE FROM metrics_daily WHERE date = '2026-11-15' AND entity_id LIKE 'pg-%'`);
    const { text, result } = await check(store, '2026-11-16');
    expect(text.startsWith('Could not check: Peak Gyms.\n')).toBe(true);
    expect(text).toContain('Peak Gyms: No data for 2026-11-15.');
    expect(text).not.toContain('all clear');
    expect(result.run).toMatchObject({ status: 'partial', clientsChecked: 4, clientsFailed: 1 });
  });

  it('F4: a rule with a missing guard param is skipped, an error event is stored, and the digest says so', async () => {
    await store.db.query(`UPDATE watch_rules SET params = $1::jsonb WHERE id = 'default-cpa-over'`, [
      JSON.stringify({ limit_cents: 5000, window_days: 5 }),
    ]);
    const { text, result } = await check(store, '2026-11-16');
    expect(text).toContain('1 rule skipped: cpa_over (min_spend_cents is missing).');
    expect(text).not.toContain('CPA $112');
    expect(text).toContain('Morning check · 5 accounts · 4 alerts across 4 accounts');
    const events = (await store.listRunEvents(result.run.id)).filter((e) => e.message === 'Rule skipped: cpa_over');
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.level === 'error')).toBe(true);
  });

  it('F4: a skipped rule on an otherwise clean date is not reported as all clear', async () => {
    await store.db.query(`UPDATE watch_rules SET params = '{}'::jsonb WHERE id = 'default-ctr-under'`);
    const { text } = await check(store, '2026-10-10');
    expect(text).not.toContain('all clear');
    expect(text).toContain('1 rule skipped: ctr_under (floor_pct is missing).');
  });

  it('all clear only when nothing fired, nothing failed and nothing was skipped', async () => {
    const { text, result } = await check(store, '2026-10-10');
    expect(text).toBe('Morning check · 5 accounts · all clear.\n\nSample data\n');
    expect(result.run.status).toBe('ok');
  });
});

describe('CLI', () => {
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { encoding: 'utf8' });

  it('check without --date exits non-zero with a usage message', () => {
    const r = cli('check');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('--date is required');
    expect(r.stderr).toContain('Usage:');
  });

  it('check with an invalid date exits non-zero', () => {
    const r = cli('check', '--date', '2026-02-30');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('is not a valid YYYY-MM-DD date');
  });

  it('an unknown command exits non-zero with usage', () => {
    const r = cli('frobnicate');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('Usage:');
  });
});
