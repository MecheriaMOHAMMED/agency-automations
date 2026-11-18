// Helpers for store and runner tests: PGlite stores from cached templates, a run-and-render
// shortcut, data extension and failing sources.
import type { PGlite } from '@electric-sql/pglite';
import { range } from '../src/domain/dates.js';
import type { DailyMetric } from '../src/domain/types.js';
import { digestForRun } from '../src/digest/load.js';
import { renderText } from '../src/digest/text.js';
import { runCheck, type RunResult } from '../src/runner/check.js';
import { AGENCY } from '../src/seed/fixtures.js';
import { seedDemo } from '../src/seed/generate.js';
import { pgliteDb } from '../src/store/db.js';
import { ConnectorError, type MetricsStore } from '../src/store/interfaces.js';
import { migrate } from '../src/store/migrate.js';
import { createPostgresStore, type PostgresStore } from '../src/store/postgres.js';

// Booting PGlite and migrating takes seconds; loading a saved data directory takes ~0.3 s.
// Each test file builds the templates once and every test starts from a copy.
let emptyTemplate: Promise<Blob> | undefined;
let seededTemplate: Promise<Blob> | undefined;

async function buildTemplate(seed: boolean): Promise<Blob> {
  const db = await pgliteDb();
  await migrate(db);
  if (seed) await seedDemo(createPostgresStore(db));
  const dump = await db.pglite.dumpDataDir('none');
  await db.close();
  return dump;
}

async function storeFrom(template: Promise<Blob>): Promise<PostgresStore> {
  const db = await pgliteDb({ loadDataDir: await template });
  return createPostgresStore(db);
}

/** A migrated, empty store. */
export function emptyStore(): Promise<PostgresStore> {
  emptyTemplate ??= buildTemplate(false);
  return storeFrom(emptyTemplate);
}

/** A migrated store holding the sample agency from docs/DEMO_DATA.md. */
export function seededStore(): Promise<PostgresStore> {
  seededTemplate ??= buildTemplate(true);
  return storeFrom(seededTemplate);
}

/** An independent copy of a store, at its current state. */
export async function copyStore(store: PostgresStore): Promise<PostgresStore> {
  const pg = (store.db as unknown as { pglite: PGlite }).pglite;
  return storeFrom(pg.dumpDataDir('none'));
}

export const closeStore = (store: PostgresStore): Promise<void> => store.db.close();

export interface Checked {
  result: RunResult;
  text: string;
}

export async function check(store: PostgresStore, date: string, source: MetricsStore = store): Promise<Checked> {
  const result = await runCheck(
    { source, alerts: store, rules: await store.listRules(AGENCY.id), timestamp: () => `${date}T07:00:00.000Z` },
    date,
  );
  return { result, text: renderText(await digestForRun(store, result.run, true)) };
}

/**
 * Appends rows from `from` to `to` for every ad set, copying a normal baseline day (2026-11-08,
 * or 2026-11-10 for lc-2, which starts on 11-09). `overrides` replaces values per ad set.
 */
export async function extendData(
  store: PostgresStore,
  from: string,
  to: string,
  overrides: Record<string, Partial<DailyMetric>> = {},
): Promise<void> {
  const rows: DailyMetric[] = [];
  for (const client of await store.listClients()) {
    for (const a of await store.listAdsets(client.id)) {
      const template =
        (await store.getMetrics(a.id, '2026-11-08', '2026-11-08'))[0] ??
        (await store.getMetrics(a.id, '2026-11-10', '2026-11-10'))[0]!;
      for (const date of range(from, to)) rows.push({ ...template, ...overrides[a.id], date });
    }
  }
  await store.insertMetrics(rows);
}

const COLUMNS: Record<string, string> = {
  spendCents: 'spend_cents', impressions: 'impressions', clicks: 'clicks', conversions: 'conversions',
};

export async function setMetric(store: PostgresStore, adsetId: string, date: string, v: Partial<DailyMetric>): Promise<void> {
  for (const [k, val] of Object.entries(v)) {
    const col = COLUMNS[k];
    if (!col) continue;
    await store.db.query(`UPDATE metrics_daily SET ${col} = $1 WHERE entity_id = $2 AND date = $3`, [val, adsetId, date]);
  }
}

/** A data source that throws ConnectorError for the given clients (or all of them). */
export function failingSource(store: PostgresStore, clientIds: string[] | 'all'): MetricsStore {
  const fails = (id: string) => clientIds === 'all' || clientIds.includes(id);
  return {
    listClients: () => store.listClients(),
    listAdsets: async (id) => {
      if (fails(id)) throw new ConnectorError(id, 'Ad platform request timed out');
      return store.listAdsets(id);
    },
    getMetrics: (adsetId, from, to) => store.getMetrics(adsetId, from, to),
  };
}

export const itemFor = (c: Checked, adsetId: string | null, ruleType: string) =>
  c.result.items.find((i) => i.alert.adsetId === adsetId && i.alert.ruleType === ruleType);
