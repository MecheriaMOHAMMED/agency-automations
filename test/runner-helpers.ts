// Helpers for runner tests: a seeded store, a run-and-render shortcut, data extension, failing sources.
import { range } from '../src/domain/dates.js';
import type { DailyMetric } from '../src/domain/types.js';
import { digestForRun } from '../src/digest/load.js';
import { renderText } from '../src/digest/text.js';
import { runCheck, type RunResult } from '../src/runner/check.js';
import { AGENCY } from '../src/seed/fixtures.js';
import { seedDemo } from '../src/seed/generate.js';
import { ConnectorError, type MetricsStore } from '../src/store/interfaces.js';
import { openSqliteStore, type SqliteStore } from '../src/store/sqlite.js';

export function seededStore(path = ':memory:'): SqliteStore {
  const store = openSqliteStore(path);
  seedDemo(store);
  return store;
}

export interface Checked {
  result: RunResult;
  text: string;
}

export function check(store: SqliteStore, date: string, source: MetricsStore = store): Checked {
  const result = runCheck(
    { source, alerts: store, rules: store.listRules(AGENCY.id), timestamp: () => `${date}T07:00:00.000Z` },
    date,
  );
  return { result, text: renderText(digestForRun(store, result.run, true)) };
}

/**
 * Appends rows from `from` to `to` for every ad set, copying a normal baseline day (2026-11-08,
 * or 2026-11-10 for lc-2, which starts on 11-09). `overrides` replaces values per ad set.
 */
export function extendData(
  store: SqliteStore,
  from: string,
  to: string,
  overrides: Record<string, Partial<DailyMetric>> = {},
): void {
  const rows: DailyMetric[] = [];
  for (const client of store.listClients()) {
    for (const a of store.listAdsets(client.id)) {
      const template =
        store.getMetrics(a.id, '2026-11-08', '2026-11-08')[0] ?? store.getMetrics(a.id, '2026-11-10', '2026-11-10')[0]!;
      for (const date of range(from, to)) rows.push({ ...template, ...overrides[a.id], date });
    }
  }
  store.insertMetrics(rows);
}

export function setMetric(store: SqliteStore, adsetId: string, date: string, v: Partial<DailyMetric>): void {
  const cols: Record<string, string> = {
    spendCents: 'spend_cents', impressions: 'impressions', clicks: 'clicks', conversions: 'conversions',
  };
  for (const [k, val] of Object.entries(v)) {
    const col = cols[k];
    if (!col) continue;
    store.db.prepare(`UPDATE metrics_daily SET ${col} = ? WHERE adset_id = ? AND date = ?`).run(val as number, adsetId, date);
  }
}

/** A data source that throws ConnectorError for the given clients (or all of them). */
export function failingSource(store: SqliteStore, clientIds: string[] | 'all'): MetricsStore {
  const fails = (id: string) => clientIds === 'all' || clientIds.includes(id);
  return {
    listClients: () => store.listClients(),
    listAdsets: (id) => {
      if (fails(id)) throw new ConnectorError(id, 'Ad platform request timed out');
      return store.listAdsets(id);
    },
    getMetrics: (adsetId, from, to) => store.getMetrics(adsetId, from, to),
  };
}

export const itemFor = (c: Checked, adsetId: string | null, ruleType: string) =>
  c.result.items.find((i) => i.alert.adsetId === adsetId && i.alert.ruleType === ruleType);
