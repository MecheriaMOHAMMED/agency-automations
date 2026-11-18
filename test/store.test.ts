// Postgres store round trips (on PGlite) and migrations.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Adset, Agency, Alert, Client, DailyMetric, Run, RunItem, WatchRule } from '../src/domain/types.js';
import { pgliteDb } from '../src/store/db.js';
import { ConnectorError } from '../src/store/interfaces.js';
import { loadMigrations, migrate, schemaVersion } from '../src/store/migrate.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { closeStore, emptyStore } from './runner-helpers.js';

const agency: Agency = { id: 'ag-1', name: 'Test Agency', timezone: 'Africa/Algiers' };
const client: Client = {
  id: 'cl-1', agencyId: 'ag-1', name: 'Test Client', slug: 'test-client', monthlyBudgetCents: 900000, owner: 'Owner A',
};
const client2: Client = { ...client, id: 'cl-2', name: 'Second', slug: 'second' };
const adsets: Adset[] = [
  { id: 'as-1', clientId: 'cl-1', name: 'Prospecting – Broad', platform: 'meta', status: 'active' },
  { id: 'as-2', clientId: 'cl-1', name: 'Shopping', platform: 'google_ads', status: 'paused' },
];
const metrics: DailyMetric[] = [
  { adsetId: 'as-1', date: '2026-11-13', spendCents: 14000, impressions: 11667, clicks: 140, conversions: 5 },
  { adsetId: 'as-1', date: '2026-11-14', spendCents: 0, impressions: 0, clicks: 0, conversions: 0 },
  { adsetId: 'as-1', date: '2026-11-15', spendCents: 14123, impressions: 11769, clicks: 141, conversions: 5 },
  { adsetId: 'as-2', date: '2026-11-15', spendCents: 10000, impressions: 6667, clicks: 160, conversions: 4 },
];
const rules: WatchRule[] = [
  {
    id: 'r-default', agencyId: 'ag-1', clientId: null, ruleType: 'cpa_over',
    params: { limit_cents: 5000, window_days: 5, min_spend_cents: 20000, entity_limits_cents: { 'as-1': 4500 } },
    severity: 'high', active: true,
  },
  { id: 'r-override', agencyId: 'ag-1', clientId: 'cl-1', ruleType: 'no_delivery', params: { days: 2 }, severity: 'medium', active: false },
];

function makeAlert(over: Partial<Alert> = {}): Alert {
  return {
    id: 'a3f9', clientId: 'cl-1', adsetId: 'as-1', ruleId: 'r-default', ruleType: 'cpa_over',
    severity: 'high', firstSeen: '2026-11-16', lastSeen: '2026-11-16', status: 'open',
    observed: { spend_cents: 56000, conversions: 5, cpa_cents: 11200, limit_cents: 7000 },
    shownObserved: { spend_cents: 56000, conversions: 5, cpa_cents: 11200, limit_cents: 7000 },
    headline: 'CPA $112 over 5 days (limit $70, spend $560)', snoozedUntil: null, cleanDays: 0, ...over,
  };
}

async function seedBasics(store: PostgresStore): Promise<void> {
  await store.insertAgency(agency);
  await store.insertClient(client);
  await store.insertClient(client2);
  for (const a of adsets) await store.insertAdset(a);
  await store.insertMetrics(metrics);
  for (const r of rules) await store.insertRule(r);
}

describe('migrations', () => {
  it('apply once, record the version, and a second run changes nothing', async () => {
    const db = await pgliteDb();
    const all = loadMigrations().map((m) => m.version);
    expect(await migrate(db)).toEqual(all);
    expect(await migrate(db)).toEqual([]);
    expect(await schemaVersion(db)).toBe(all[all.length - 1]);
    const tables = (await db.query<{ t: string }>(
      `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`,
    )).map((r) => r.t);
    expect(tables).toEqual(expect.arrayContaining([
      'agency', 'alerts', 'clients', 'entities', 'invites', 'metrics_daily', 'run_events', 'run_items', 'runs',
      'schema_migrations', 'sessions', 'settings', 'users', 'watch_rules',
    ]));
    await db.close();
  });
});

describe('postgres store', () => {
  let store: PostgresStore;
  beforeEach(async () => {
    store = await emptyStore();
  });
  afterEach(() => closeStore(store));

  it('round-trips agencies, clients and ad sets in insert order', async () => {
    await seedBasics(store);
    expect(await store.listAgencies()).toEqual([agency]);
    expect(await store.getAgency('ag-1')).toEqual(agency);
    expect(await store.getAgency('missing')).toBeUndefined();
    expect(await store.listClients()).toEqual([client, client2]);
    expect(await store.listAdsets('cl-1')).toEqual(adsets);
    expect(await store.listAdsets('cl-2')).toEqual([]);
  });

  it('lists only watched ad sets', async () => {
    await seedBasics(store);
    await store.db.query(`UPDATE entities SET watched = FALSE WHERE id = 'as-2'`);
    expect((await store.listAdsets('cl-1')).map((a) => a.id)).toEqual(['as-1']);
  });

  it('reads metrics with an inclusive date range, ordered by date', async () => {
    await seedBasics(store);
    expect(await store.getMetrics('as-1', '2026-11-13', '2026-11-15')).toEqual(metrics.slice(0, 3));
    expect(await store.getMetrics('as-1', '2026-11-14', '2026-11-14')).toEqual([metrics[1]]);
    expect(await store.getMetrics('as-1', '2026-11-16', '2026-11-20')).toEqual([]);
    expect(await store.getMetrics('as-2', '2026-11-01', '2026-11-30')).toEqual([metrics[3]]);
  });

  it('rejects a duplicate metrics row and rows for an unknown ad set', async () => {
    await seedBasics(store);
    await expect(store.insertMetrics([metrics[0]!])).rejects.toThrow();
    await expect(store.insertMetrics([{ ...metrics[0]!, adsetId: 'nope' }])).rejects.toThrow(/unknown ad sets/);
  });

  it('round-trips rules with JSON params, a null client and the active flag', async () => {
    await seedBasics(store);
    expect(await store.listRules('ag-1')).toEqual(rules);
    expect(await store.listRules('other')).toEqual([]);
  });

  it('round-trips alerts, keeps null observed values, and lists only live ones', async () => {
    const open = makeAlert({ observed: { spend_cents: 24000, conversions: 0, cpa_cents: null, limit_cents: 7000 } });
    const resolved = makeAlert({ id: 'b001', adsetId: null, ruleType: 'budget_pace', status: 'resolved' });
    await store.upsertAlert(open);
    await store.upsertAlert(resolved);
    expect(await store.getAlert('a3f9')).toEqual(open);
    expect(await store.listAlerts()).toEqual([open, resolved]);
    expect(await store.listLiveAlerts()).toEqual([open]);
    expect(await store.listLiveAlerts('cl-2')).toEqual([]);
  });

  it('upsert replaces an alert by id', async () => {
    await store.upsertAlert(makeAlert());
    const updated = makeAlert({ lastSeen: '2026-11-17', cleanDays: 1, observed: { cpa_cents: 13000 } });
    await store.upsertAlert(updated);
    expect(await store.listAlerts()).toEqual([updated]);
  });

  it('acknowledges, snoozes and resolves live alerts only', async () => {
    await store.upsertAlert(makeAlert());
    expect(await store.acknowledgeAlert('a3f9')).toBe(true);
    expect(await store.snoozeAlert('a3f9', '2026-11-19')).toBe(true);
    expect(await store.getAlert('a3f9')).toMatchObject({ status: 'snoozed', snoozedUntil: '2026-11-19' });
    expect(await store.resolveAlert('a3f9')).toBe(true);
    expect(await store.getAlert('a3f9')).toMatchObject({ status: 'resolved', snoozedUntil: null });
    expect(await store.acknowledgeAlert('a3f9')).toBe(false);
    expect(await store.acknowledgeAlert('missing')).toBe(false);
  });

  it('round-trips runs, events and items, and finds the last and latest run', async () => {
    const run1: Run = {
      id: 'run-1', checkDate: '2026-11-16', startedAt: '2026-11-16T07:00:00Z', finishedAt: '2026-11-16T07:00:01Z',
      status: 'ok', clientsChecked: 5, clientsFailed: 0,
    };
    const run2: Run = { ...run1, id: 'run-2', finishedAt: '2026-11-16T07:05:00Z', status: 'partial', clientsFailed: 1 };
    const run3: Run = { ...run1, id: 'run-3', checkDate: '2026-11-15' };
    for (const r of [run1, run2, run3]) await store.saveRun(r);
    expect(await store.getRun('run-1')).toEqual(run1);
    expect(await store.getLastRunForDate('2026-11-16')).toEqual(run2);
    expect(await store.getLatestRun()).toEqual(run2);
    expect(await store.countRunsForDate('2026-11-16')).toBe(2);

    await store.addRunEvent({ runId: 'run-2', level: 'error', message: 'Could not check Peak Gyms', detail: 'timeout' });
    expect(await store.listRunEvents('run-2')).toEqual([
      { id: expect.any(Number), runId: 'run-2', level: 'error', message: 'Could not check Peak Gyms', detail: 'timeout' },
    ]);

    const items: RunItem[] = [
      { runId: 'run-2', alertId: 'a3f9', kind: 'new', clientId: 'cl-1', adsetId: 'as-1', ruleType: 'cpa_over',
        severity: 'high', headline: 'CPA $112', observed: { cpa_cents: 11200 } },
      { runId: 'run-2', alertId: 'b001', kind: 'suppressed', clientId: 'cl-1', adsetId: null, ruleType: 'budget_pace',
        severity: 'medium', headline: 'On pace', observed: { projected_cents: 1164000 } },
    ];
    await store.addRunItems(items);
    expect(await store.listRunItems('run-2')).toEqual(items);
  });

  it('a transaction rolls back every write when it fails', async () => {
    await expect(
      store.transaction(async (tx) => {
        await tx.upsertAlert(makeAlert());
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await store.listAlerts()).toEqual([]);
  });

  it('clearHistory removes alerts and runs but keeps config and metrics', async () => {
    await seedBasics(store);
    await store.upsertAlert(makeAlert());
    await store.saveRun({ id: 'r', checkDate: '2026-11-16', startedAt: 's', finishedAt: 'f', status: 'ok', clientsChecked: 1, clientsFailed: 0 });
    await store.clearHistory();
    expect(await store.listAlerts()).toEqual([]);
    expect(await store.getRun('r')).toBeUndefined();
    expect(await store.listClients()).toHaveLength(2);
  });

  it('a scheduled run happens once per workflow, client and period; manual runs may repeat', async () => {
    const insert = (id: string, trigger: string) =>
      store.db.query(
        `INSERT INTO runs (id, period_key, trigger, check_date, started_at, finished_at, status, clients_checked, clients_failed)
         VALUES ($1, '2026-11-16', $2, '2026-11-16', 's', 'f', 'ok', 1, 0)`,
        [id, trigger],
      );
    await insert('m1', 'manual');
    await insert('m2', 'manual');
    await insert('s1', 'schedule');
    await expect(insert('s2', 'schedule')).rejects.toThrow();
  });
});

describe('ConnectorError', () => {
  it('carries the client id', () => {
    const err = new ConnectorError('cl-1', 'timeout');
    expect(err).toBeInstanceOf(Error);
    expect(err.clientId).toBe('cl-1');
    expect(err.name).toBe('ConnectorError');
  });
});
