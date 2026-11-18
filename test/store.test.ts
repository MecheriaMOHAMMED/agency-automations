import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Adset, Agency, Alert, Client, DailyMetric, Run, RunItem, WatchRule } from '../src/domain/types.js';
import { ConnectorError } from '../src/store/interfaces.js';
import { SCHEMA_VERSION, openSqliteStore, type SqliteStore } from '../src/store/sqlite.js';

const agency: Agency = { id: 'ag-1', name: 'Test Agency', timezone: 'Africa/Algiers' };
const client: Client = {
  id: 'cl-1', agencyId: 'ag-1', name: 'Test Client', slug: 'test-client',
  monthlyBudgetCents: 900000, owner: 'Owner A',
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
  {
    id: 'r-override', agencyId: 'ag-1', clientId: 'cl-1', ruleType: 'no_delivery',
    params: { days: 2 }, severity: 'medium', active: false,
  },
];

function makeAlert(over: Partial<Alert> = {}): Alert {
  return {
    id: 'a3f9', clientId: 'cl-1', adsetId: 'as-1', ruleId: 'r-default', ruleType: 'cpa_over',
    severity: 'high', firstSeen: '2026-11-16', lastSeen: '2026-11-16', status: 'open',
    observed: { spend_cents: 56000, conversions: 5, cpa_cents: 11200, limit_cents: 7000 },
    shownObserved: { spend_cents: 56000, conversions: 5, cpa_cents: 11200, limit_cents: 7000 },
    headline: 'CPA $112 over 5 days (limit $70, spend $560)',
    snoozedUntil: null, cleanDays: 0,
    ...over,
  };
}

function seedBasics(store: SqliteStore): void {
  store.insertAgency(agency);
  store.insertClient(client);
  store.insertClient(client2);
  for (const a of adsets) store.insertAdset(a);
  store.insertMetrics(metrics);
  for (const r of rules) store.insertRule(r);
}

describe('sqlite store', () => {
  let store: SqliteStore;

  beforeEach(() => {
    store = openSqliteStore(':memory:');
  });
  afterEach(() => store.close());

  it('migrates a fresh database to the current schema version', () => {
    expect(store.db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
    const tables = (store.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all() as { name: string }[])
      .map((t) => t.name)
      .filter((n) => n !== 'sqlite_sequence');
    expect(tables).toEqual([
      'adsets', 'agencies', 'alerts', 'clients', 'metrics_daily', 'run_events', 'run_items', 'runs', 'watch_rules',
    ]);
  });

  it('round-trips agencies and clients', () => {
    seedBasics(store);
    expect(store.listAgencies()).toEqual([agency]);
    expect(store.getAgency('ag-1')).toEqual(agency);
    expect(store.getAgency('missing')).toBeUndefined();
    expect(store.listClients()).toEqual([client, client2]);
  });

  it('round-trips ad sets per client, in insert order', () => {
    seedBasics(store);
    expect(store.listAdsets('cl-1')).toEqual(adsets);
    expect(store.listAdsets('cl-2')).toEqual([]);
  });

  it('reads metrics with an inclusive date range, ordered by date', () => {
    seedBasics(store);
    expect(store.getMetrics('as-1', '2026-11-13', '2026-11-15')).toEqual(metrics.slice(0, 3));
    expect(store.getMetrics('as-1', '2026-11-14', '2026-11-14')).toEqual([metrics[1]]);
    expect(store.getMetrics('as-1', '2026-11-16', '2026-11-20')).toEqual([]);
    expect(store.getMetrics('as-2', '2026-11-01', '2026-11-30')).toEqual([metrics[3]]);
  });

  it('rejects a duplicate metrics row for the same ad set and date', () => {
    seedBasics(store);
    expect(() => store.insertMetrics([metrics[0]!])).toThrow();
  });

  it('round-trips rules, including JSON params, null client and the active flag', () => {
    seedBasics(store);
    expect(store.listRules('ag-1')).toEqual(rules);
    expect(store.listRules('other')).toEqual([]);
  });

  it('round-trips alerts and lists only live ones', () => {
    seedBasics(store);
    const open = makeAlert();
    const resolved = makeAlert({ id: 'b001', adsetId: null, ruleType: 'budget_pace', status: 'resolved' });
    store.upsertAlert(open);
    store.upsertAlert(resolved);

    expect(store.getAlert('a3f9')).toEqual(open);
    expect(store.getAlert('b001')).toEqual(resolved);
    expect(store.listAlerts()).toEqual([open, resolved]);
    expect(store.listLiveAlerts()).toEqual([open]);
    expect(store.listLiveAlerts('cl-1')).toEqual([open]);
    expect(store.listLiveAlerts('cl-2')).toEqual([]);
  });

  it('keeps a null observed value (cpa_cents with zero conversions)', () => {
    const a = makeAlert({ observed: { spend_cents: 24000, conversions: 0, cpa_cents: null, limit_cents: 7000 } });
    store.upsertAlert(a);
    expect(store.getAlert(a.id)?.observed.cpa_cents).toBeNull();
  });

  it('upsert replaces an existing alert by id', () => {
    store.upsertAlert(makeAlert());
    const updated = makeAlert({ lastSeen: '2026-11-17', cleanDays: 1, observed: { cpa_cents: 13000 } });
    store.upsertAlert(updated);
    expect(store.listAlerts()).toEqual([updated]);
  });

  it('acknowledges, snoozes and resolves live alerts only', () => {
    store.upsertAlert(makeAlert());
    expect(store.acknowledgeAlert('a3f9')).toBe(true);
    expect(store.getAlert('a3f9')?.status).toBe('acknowledged');

    expect(store.snoozeAlert('a3f9', '2026-11-19')).toBe(true);
    expect(store.getAlert('a3f9')).toMatchObject({ status: 'snoozed', snoozedUntil: '2026-11-19' });

    expect(store.resolveAlert('a3f9')).toBe(true);
    expect(store.getAlert('a3f9')).toMatchObject({ status: 'resolved', snoozedUntil: null });

    // A resolved alert cannot be acknowledged or snoozed again.
    expect(store.acknowledgeAlert('a3f9')).toBe(false);
    expect(store.snoozeAlert('a3f9', '2026-11-20')).toBe(false);
    expect(store.acknowledgeAlert('missing')).toBe(false);
  });

  it('round-trips runs, run events and run items, and finds the last run for a date', () => {
    const run1: Run = {
      id: 'run-1', checkDate: '2026-11-16', startedAt: '2026-11-16T07:00:00',
      finishedAt: '2026-11-16T07:00:01', status: 'ok', clientsChecked: 5, clientsFailed: 0,
    };
    const run2: Run = { ...run1, id: 'run-2', finishedAt: '2026-11-16T07:05:00', status: 'partial', clientsFailed: 1 };
    store.saveRun(run1);
    store.saveRun(run2);
    expect(store.getRun('run-1')).toEqual(run1);
    expect(store.getLastRunForDate('2026-11-16')).toEqual(run2);
    expect(store.getLastRunForDate('2026-11-17')).toBeUndefined();

    store.addRunEvent({ runId: 'run-2', level: 'error', message: 'Could not check Peak Gyms', detail: 'timeout' });
    store.addRunEvent({ runId: 'run-2', level: 'info', message: 'done', detail: null });
    expect(store.listRunEvents('run-2')).toEqual([
      { id: 1, runId: 'run-2', level: 'error', message: 'Could not check Peak Gyms', detail: 'timeout' },
      { id: 2, runId: 'run-2', level: 'info', message: 'done', detail: null },
    ]);

    const items: RunItem[] = [
      {
        runId: 'run-2', alertId: 'a3f9', kind: 'new', clientId: 'cl-1', adsetId: 'as-1',
        ruleType: 'cpa_over', severity: 'high',
        headline: 'CPA $112 over 5 days (limit $70, spend $560)', observed: { cpa_cents: 11200 },
      },
      {
        runId: 'run-2', alertId: 'b001', kind: 'suppressed', clientId: 'cl-1', adsetId: null,
        ruleType: 'budget_pace', severity: 'medium',
        headline: 'On pace for $11,640 against a $9,000 budget (+29%)', observed: { projected_cents: 1164000 },
      },
    ];
    store.addRunItems(items);
    expect(store.listRunItems('run-2')).toEqual(items);
    expect(store.listRunItems('run-1')).toEqual([]);
  });

  it('clearHistory removes alerts and runs but keeps config and metrics', () => {
    seedBasics(store);
    store.upsertAlert(makeAlert());
    store.saveRun({
      id: 'run-1', checkDate: '2026-11-16', startedAt: 's', finishedAt: 'f',
      status: 'ok', clientsChecked: 1, clientsFailed: 0,
    });
    store.addRunEvent({ runId: 'run-1', level: 'info', message: 'x', detail: null });
    store.clearHistory();

    expect(store.listAlerts()).toEqual([]);
    expect(store.getRun('run-1')).toBeUndefined();
    expect(store.listRunEvents('run-1')).toEqual([]);
    expect(store.listClients()).toHaveLength(2);
    expect(store.getMetrics('as-1', '2026-11-01', '2026-11-30')).toHaveLength(3);
  });

  it('clearConfigAndMetrics empties config and metric tables', () => {
    seedBasics(store);
    store.clearConfigAndMetrics();
    expect(store.listClients()).toEqual([]);
    expect(store.listAgencies()).toEqual([]);
    expect(store.getMetrics('as-1', '2026-11-01', '2026-11-30')).toEqual([]);
  });
});

describe('sqlite store on disk', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'adcheck-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('persists across reopen and does not re-run migrations', () => {
    const path = join(dir, 'test.db');
    const first = openSqliteStore(path);
    seedBasics(first);
    first.upsertAlert(makeAlert());
    first.close();

    const second = openSqliteStore(path);
    expect(second.db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
    expect(second.listClients()).toEqual([client, client2]);
    expect(second.getMetrics('as-1', '2026-11-13', '2026-11-15')).toEqual(metrics.slice(0, 3));
    expect(second.getAlert('a3f9')).toEqual(makeAlert());
    second.close();
  });
});

describe('ConnectorError', () => {
  it('carries the client id', () => {
    const err = new ConnectorError('cl-1', 'timeout');
    expect(err).toBeInstanceOf(Error);
    expect(err.clientId).toBe('cl-1');
    expect(err.message).toBe('timeout');
    expect(err.name).toBe('ConnectorError');
  });
});
