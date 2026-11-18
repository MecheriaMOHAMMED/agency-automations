// Phase 4 gate: the dedupe scenario from DEMO_DATA section 6, plus unit tests of the pure reconcile step.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Alert } from '../src/domain/types.js';
import type { EngineHit } from '../src/rules/index.js';
import { acknowledge, snooze } from '../src/runner/actions.js';
import { hasWorsened, reconcile } from '../src/runner/dedupe.js';
import { openSqliteStore, type SqliteStore } from '../src/store/sqlite.js';
import { check, extendData, itemFor, seededStore, setMetric } from './runner-helpers.js';

const OVER_CAP = { spendCents: 42000, conversions: 12, impressions: 35000, clicks: 490 };

describe('dedupe scenario (DEMO_DATA section 6)', () => {
  let dir: string;
  let store: SqliteStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'adcheck-dedupe-'));
    store = seededStore(join(dir, 'demo.db'));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('new, then suppressed, then re-shown on a copy when worsened by 25%, then resolved, then new again', () => {
    // First date the E3 alert fires: 11-15 (yesterday 11-14 is the first $420 day).
    const d15 = check(store, '2026-11-15');
    const first = itemFor(d15, 'nv-2', 'daily_spend_over')!;
    expect(first.kind).toBe('new');
    expect(d15.text).toContain(`[${first.alert.id}] Overspend · Trial – Retargeting`);
    expect(d15.text).toContain('Spent $420 yesterday (cap $300)');

    // Next date: same spend, so suppressed and only counted in the footer.
    const d16 = check(store, '2026-11-16');
    const again = itemFor(d16, 'nv-2', 'daily_spend_over')!;
    expect(again.kind).toBe('suppressed');
    expect(again.alert.id).toBe(first.alert.id);
    expect(d16.text).not.toContain('Spent $420');
    expect(d16.text).toMatch(/\d+ repeat alerts? not shown\./);
    expect(store.getAlert(first.alert.id)).toMatchObject({ status: 'open', lastSeen: '2026-11-16', cleanDays: 0 });

    // Copy the store, raise nv-2's yesterday spend by 25% on the copy, run again: re-shown.
    const copyPath = join(dir, 'copy.db');
    store.db.exec(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`);
    const copy = openSqliteStore(copyPath);
    try {
      setMetric(copy, 'nv-2', '2026-11-15', { spendCents: 52500 });
      const worse = check(copy, '2026-11-16');
      const reshown = itemFor(worse, 'nv-2', 'daily_spend_over')!;
      expect(reshown.kind).toBe('reshown');
      expect(worse.text).toContain('Spent $525 yesterday (cap $300)');
      expect(copy.getAlert(first.alert.id)?.shownObserved.spend_cents).toBe(52500);
    } finally {
      copy.close();
    }
    // The original store is untouched by the copy.
    expect(store.getAlert(first.alert.id)?.shownObserved.spend_cents).toBe(42000);

    // Data back to normal for 2 consecutive check dates: resolved.
    extendData(store, '2026-11-16', '2026-11-20');
    check(store, '2026-11-17');
    expect(store.getAlert(first.alert.id)).toMatchObject({ status: 'open', cleanDays: 1 });
    const d18 = check(store, '2026-11-18');
    expect(store.getAlert(first.alert.id)).toMatchObject({ status: 'resolved', cleanDays: 2 });
    expect(d18.text).not.toContain('Trial – Retargeting');

    // A resolved alert that fires again is a new alert.
    setMetric(store, 'nv-2', '2026-11-19', OVER_CAP);
    const d20 = check(store, '2026-11-20');
    const refired = itemFor(d20, 'nv-2', 'daily_spend_over')!;
    expect(refired.kind).toBe('new');
    expect(refired.alert.id).not.toBe(first.alert.id);
    expect(store.getAlert(first.alert.id)?.status).toBe('resolved');
  });

  it('one clean day then a hit resets clean_days', () => {
    extendData(store, '2026-11-16', '2026-11-20', { 'nv-2': OVER_CAP });
    setMetric(store, 'nv-2', '2026-11-16', { spendCents: 21000, conversions: 6, impressions: 17500, clicks: 245 });
    const id = itemFor(check(store, '2026-11-15'), 'nv-2', 'daily_spend_over')!.alert.id;
    check(store, '2026-11-16');
    check(store, '2026-11-17'); // yesterday 11-16 normal
    expect(store.getAlert(id)).toMatchObject({ status: 'open', cleanDays: 1 });
    check(store, '2026-11-18'); // yesterday 11-17 over cap again
    expect(store.getAlert(id)).toMatchObject({ status: 'open', cleanDays: 0 });
  });

  it('ack hides an open alert while it keeps firing', () => {
    extendData(store, '2026-11-16', '2026-11-20', { 'nv-2': OVER_CAP });
    const id = itemFor(check(store, '2026-11-15'), 'nv-2', 'daily_spend_over')!.alert.id;
    expect(acknowledge(store, id).ok).toBe(true);

    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18']) {
      const c = check(store, date);
      expect(itemFor(c, 'nv-2', 'daily_spend_over')?.kind, date).toBe('suppressed');
      expect(c.text, date).not.toContain(`[${id}]`);
      expect(store.getAlert(id)?.status).toBe('acknowledged');
    }
  });

  it('an acknowledged alert is not re-shown even when it worsens', () => {
    extendData(store, '2026-11-16', '2026-11-20', { 'nv-2': { ...OVER_CAP, spendCents: 80000 } });
    const id = itemFor(check(store, '2026-11-15'), 'nv-2', 'daily_spend_over')!.alert.id;
    acknowledge(store, id);
    const c = check(store, '2026-11-17');
    expect(itemFor(c, 'nv-2', 'daily_spend_over')?.kind).toBe('suppressed');
  });

  it('snooze --days 3 hides it for 3 check dates, then it reappears', () => {
    extendData(store, '2026-11-16', '2026-11-20', { 'nv-2': OVER_CAP });
    const id = itemFor(check(store, '2026-11-15'), 'nv-2', 'daily_spend_over')!.alert.id;
    const s = snooze(store, id, 3);
    expect(s.ok && s.alert.snoozedUntil).toBe('2026-11-18');

    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18']) {
      const c = check(store, date);
      expect(itemFor(c, 'nv-2', 'daily_spend_over')?.kind, date).toBe('suppressed');
      expect(c.text, date).not.toContain(`[${id}]`);
      expect(store.getAlert(id)?.status).toBe('snoozed');
    }
    const back = check(store, '2026-11-19');
    expect(itemFor(back, 'nv-2', 'daily_spend_over')?.kind).toBe('reshown');
    expect(back.text).toContain(`[${id}] Overspend · Trial – Retargeting`);
    expect(store.getAlert(id)).toMatchObject({ status: 'open', snoozedUntil: null });
  });

  it('ack and snooze refuse unknown and resolved alerts', () => {
    expect(acknowledge(store, 'zzzz')).toEqual({ ok: false, reason: 'No alert with id zzzz.' });
    const id = itemFor(check(store, '2026-11-16'), 'nv-2', 'daily_spend_over')!.alert.id;
    store.resolveAlert(id);
    expect(snooze(store, id, 3)).toEqual({ ok: false, reason: `Alert ${id} is resolved.` });
    expect(snooze(store, id, 0).ok).toBe(false);
  });

  it('the same fresh check gives the same digest and the same alert ids', () => {
    const a = check(store, '2026-11-16').text;
    store.clearHistory();
    const b = check(store, '2026-11-16').text;
    expect(b).toBe(a);
  });
});

describe('hasWorsened', () => {
  it('higher is worse by default, at least 20%', () => {
    expect(hasWorsened({ spend_cents: 42000 }, { spend_cents: 50399 }, 'spend_cents')).toBe(false);
    expect(hasWorsened({ spend_cents: 42000 }, { spend_cents: 50400 }, 'spend_cents')).toBe(true);
    expect(hasWorsened({ cpa_cents: 10000 }, { cpa_cents: 5000 }, 'cpa_cents')).toBe(false);
  });

  it('lower is worse for ctr_pct', () => {
    expect(hasWorsened({ ctr_pct: 0.5 }, { ctr_pct: 0.41 }, 'ctr_pct')).toBe(false);
    expect(hasWorsened({ ctr_pct: 0.5 }, { ctr_pct: 0.4 }, 'ctr_pct')).toBe(true);
    expect(hasWorsened({ ctr_pct: 0.5 }, { ctr_pct: 0.9 }, 'ctr_pct')).toBe(false);
  });

  it('never for a null key, a missing or null value, or a zero baseline', () => {
    expect(hasWorsened({ days: 3 }, { days: 9 }, null)).toBe(false);
    expect(hasWorsened({ cpa_cents: null }, { cpa_cents: 9000 }, 'cpa_cents')).toBe(false);
    expect(hasWorsened({}, { spend_cents: 9000 }, 'spend_cents')).toBe(false);
    expect(hasWorsened({ spend_cents: 0 }, { spend_cents: 9000 }, 'spend_cents')).toBe(false);
  });
});

describe('reconcile (pure)', () => {
  const hit: EngineHit = {
    ruleId: 'r', ruleType: 'cpa_over', severity: 'high', clientId: 'c', adsetId: 'a',
    headline: 'h', observed: { cpa_cents: 10000 }, worseningKey: 'cpa_cents',
  };
  const stored = (over: Partial<Alert>): Alert => ({
    id: 'x1', clientId: 'c', adsetId: 'a', ruleId: 'r', ruleType: 'cpa_over', severity: 'high',
    firstSeen: '2026-11-10', lastSeen: '2026-11-15', status: 'open', observed: { cpa_cents: 10000 },
    shownObserved: { cpa_cents: 10000 }, headline: 'h', snoozedUntil: null, cleanDays: 0, ...over,
  });

  it('compares against the value when last shown, not the latest stored value', () => {
    // Shown at 100, then drifted to 115 (suppressed), now 121: 21% above what was shown.
    const live = [stored({ observed: { cpa_cents: 11500 } })];
    const r = reconcile({ checkDate: '2026-11-16', hits: [{ ...hit, observed: { cpa_cents: 12100 } }], live, newId: () => 'n' });
    expect(r.items[0]?.kind).toBe('reshown');
  });

  it('a snooze ending today still hides; one that ended yesterday shows', () => {
    const run = (until: string) =>
      reconcile({ checkDate: '2026-11-16', hits: [hit], live: [stored({ status: 'snoozed', snoozedUntil: until })], newId: () => 'n' })
        .items[0]?.kind;
    expect(run('2026-11-16')).toBe('suppressed');
    expect(run('2026-11-15')).toBe('reshown');
  });

  it('alerts with no hit count clean days and resolve at 2; snooze state clears on resolve', () => {
    const r1 = reconcile({ checkDate: '2026-11-16', hits: [], live: [stored({ status: 'snoozed', snoozedUntil: '2026-11-30' })], newId: () => 'n' });
    expect(r1.changed[0]).toMatchObject({ cleanDays: 1, status: 'snoozed' });
    const r2 = reconcile({ checkDate: '2026-11-17', hits: [], live: [r1.changed[0]!], newId: () => 'n' });
    expect(r2.changed[0]).toMatchObject({ cleanDays: 2, status: 'resolved', snoozedUntil: null });
    expect(r2.items).toEqual([]);
  });
});
