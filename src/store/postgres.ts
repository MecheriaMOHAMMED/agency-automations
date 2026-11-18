// Postgres implementation of the store interfaces (production on Postgres, tests on PGlite).
import type {
  Adset,
  AdsetStatus,
  Agency,
  Alert,
  AlertStatus,
  Client,
  DailyMetric,
  EventLevel,
  Observed,
  Platform,
  Run,
  RunEvent,
  RunItem,
  RunItemKind,
  RunStatus,
  RuleType,
  Severity,
  WatchRule,
} from '../domain/types.js';
import type { Db } from './db.js';
import type { AlertStore, MetricsStore, RuleStore, SeedWriter } from './interfaces.js';

export type PostgresStore = MetricsStore &
  RuleStore &
  AlertStore &
  SeedWriter & {
    readonly db: Db;
    transaction<T>(fn: (store: PostgresStore) => Promise<T>): Promise<T>;
    /** The same data, limited to one agency's clients (the instance's own, or the sample agency). */
    forAgency(agencyId: string): MetricsStore;
  };

// Ad platform names in the domain vs. connection sources in the database.
const SOURCE_BY_PLATFORM: Record<Platform, string> = { meta: 'meta_ads', google_ads: 'google_ads' };
const platformOf = (source: string): Platform => (source === 'google_ads' ? 'google_ads' : 'meta');

interface AgencyRow { id: string; name: string; timezone: string }
interface ClientRow {
  id: string; agency_id: string; name: string; slug: string; monthly_budget_cents: number; owner: string;
}
interface EntityRow { id: string; client_id: string; name: string; source: string; status: string }
interface MetricRow {
  entity_id: string; date: string; spend_cents: number; impressions: number; clicks: number; conversions: number;
}
interface RuleRow {
  id: string; agency_id: string; client_id: string | null; rule_type: string;
  params: Record<string, unknown>; severity: string; active: boolean;
}
interface AlertRow {
  id: string; client_id: string; adset_id: string | null; rule_id: string; rule_type: string; severity: string;
  first_seen: string; last_seen: string; status: string; observed: Observed; shown_observed: Observed;
  headline: string; snoozed_until: string | null; clean_days: number;
}
interface RunRow {
  id: string; agency_id: string | null; check_date: string; started_at: string; finished_at: string; status: string;
  clients_checked: number; clients_failed: number;
}
interface RunEventRow { id: number; run_id: string; level: string; message: string; detail: string | null }
interface RunItemRow {
  run_id: string; alert_id: string; kind: string; client_id: string; adset_id: string | null;
  rule_type: string; severity: string; headline: string; observed: Observed;
}

const toAgency = (r: AgencyRow): Agency => ({ id: r.id, name: r.name, timezone: r.timezone });
const toClient = (r: ClientRow): Client => ({
  id: r.id, agencyId: r.agency_id, name: r.name, slug: r.slug,
  monthlyBudgetCents: r.monthly_budget_cents, owner: r.owner,
});
const toAdset = (r: EntityRow): Adset => ({
  id: r.id, clientId: r.client_id, name: r.name, platform: platformOf(r.source), status: r.status as AdsetStatus,
});
const toMetric = (r: MetricRow): DailyMetric => ({
  adsetId: r.entity_id, date: r.date, spendCents: r.spend_cents,
  impressions: r.impressions, clicks: r.clicks, conversions: r.conversions,
});
const toRule = (r: RuleRow): WatchRule => ({
  id: r.id, agencyId: r.agency_id, clientId: r.client_id, ruleType: r.rule_type as RuleType,
  params: r.params, severity: r.severity as Severity, active: r.active,
});
const toAlert = (r: AlertRow): Alert => ({
  id: r.id, clientId: r.client_id, adsetId: r.adset_id, ruleId: r.rule_id,
  ruleType: r.rule_type as RuleType, severity: r.severity as Severity,
  firstSeen: r.first_seen, lastSeen: r.last_seen, status: r.status as AlertStatus,
  observed: r.observed, shownObserved: r.shown_observed, headline: r.headline,
  snoozedUntil: r.snoozed_until, cleanDays: r.clean_days,
});
const toRun = (r: RunRow): Run => ({
  id: r.id, checkDate: r.check_date, startedAt: r.started_at, finishedAt: r.finished_at,
  status: r.status as RunStatus, clientsChecked: r.clients_checked, clientsFailed: r.clients_failed,
  ...(r.agency_id ? { agencyId: r.agency_id } : {}),
});
const toRunEvent = (r: RunEventRow): RunEvent => ({
  id: r.id, runId: r.run_id, level: r.level as EventLevel, message: r.message, detail: r.detail,
});
const toRunItem = (r: RunItemRow): RunItem => ({
  runId: r.run_id, alertId: r.alert_id, kind: r.kind as RunItemKind, clientId: r.client_id,
  adsetId: r.adset_id, ruleType: r.rule_type as RuleType, severity: r.severity as Severity,
  headline: r.headline, observed: r.observed,
});

const LIVE = `('open', 'acknowledged', 'snoozed')`;
const ALERT_COLS = `id, client_id, adset_id, rule_id, rule_type, severity, first_seen, last_seen, status,
  observed, shown_observed, headline, snoozed_until, clean_days`;
const METRICS_CHUNK = 500;

export function createPostgresStore(db: Db): PostgresStore {
  const one = async <T>(sql: string, params: unknown[] = []): Promise<T | undefined> =>
    (await db.query<T>(sql, params))[0];
  const setStatus = async (id: string, status: AlertStatus, snoozedUntil: string | null): Promise<boolean> =>
    (await db.query(
      `UPDATE alerts SET status = $1, snoozed_until = $2 WHERE id = $3 AND status IN ${LIVE} RETURNING id`,
      [status, snoozedUntil, id],
    )).length > 0;

  const store: PostgresStore = {
    db,
    transaction: (fn) => db.transaction((tx) => fn(createPostgresStore(tx))),

    forAgency: (agencyId) => ({
      listClients: async () =>
        (await db.query<ClientRow>(`SELECT * FROM clients WHERE agency_id = $1 AND watched ORDER BY seq`, [agencyId])).map(toClient),
      listAdsets: (clientId) => store.listAdsets(clientId),
      getMetrics: (adsetId, from, to) => store.getMetrics(adsetId, from, to),
    }),

    // MetricsStore
    listClients: async () =>
      (await db.query<ClientRow>(`SELECT * FROM clients ORDER BY seq`)).map(toClient),
    listAdsets: async (clientId) =>
      (await db.query<EntityRow>(
        `SELECT * FROM entities WHERE client_id = $1 AND level = 'adset' AND watched ORDER BY seq`,
        [clientId],
      )).map(toAdset),
    getMetrics: async (adsetId, from, to) =>
      (await db.query<MetricRow>(
        `SELECT entity_id, date, spend_cents, impressions, clicks, conversions FROM metrics_daily
         WHERE entity_id = $1 AND level = 'adset' AND date >= $2 AND date <= $3 ORDER BY date`,
        [adsetId, from, to],
      )).map(toMetric),

    // RuleStore
    listAgencies: async () => (await db.query<AgencyRow>(`SELECT * FROM agency ORDER BY seq`)).map(toAgency),
    getAgency: async (id) => {
      const r = await one<AgencyRow>(`SELECT * FROM agency WHERE id = $1`, [id]);
      return r ? toAgency(r) : undefined;
    },
    listRules: async (agencyId) =>
      (await db.query<RuleRow>(`SELECT * FROM watch_rules WHERE agency_id = $1 ORDER BY seq`, [agencyId])).map(toRule),

    // AlertStore
    getAlert: async (id) => {
      const r = await one<AlertRow>(`SELECT ${ALERT_COLS} FROM alerts WHERE id = $1`, [id]);
      return r ? toAlert(r) : undefined;
    },
    listAlerts: async () => (await db.query<AlertRow>(`SELECT ${ALERT_COLS} FROM alerts ORDER BY seq`)).map(toAlert),
    listLiveAlerts: async (clientId) =>
      (clientId === undefined
        ? await db.query<AlertRow>(`SELECT ${ALERT_COLS} FROM alerts WHERE status IN ${LIVE} ORDER BY seq`)
        : await db.query<AlertRow>(
            `SELECT ${ALERT_COLS} FROM alerts WHERE status IN ${LIVE} AND client_id = $1 ORDER BY seq`,
            [clientId],
          )
      ).map(toAlert),
    upsertAlert: async (a) => {
      await db.query(
        `INSERT INTO alerts (${ALERT_COLS})
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14)
         ON CONFLICT (id) DO UPDATE SET
           client_id = EXCLUDED.client_id, adset_id = EXCLUDED.adset_id, rule_id = EXCLUDED.rule_id,
           rule_type = EXCLUDED.rule_type, severity = EXCLUDED.severity, first_seen = EXCLUDED.first_seen,
           last_seen = EXCLUDED.last_seen, status = EXCLUDED.status, observed = EXCLUDED.observed,
           shown_observed = EXCLUDED.shown_observed, headline = EXCLUDED.headline,
           snoozed_until = EXCLUDED.snoozed_until, clean_days = EXCLUDED.clean_days`,
        [
          a.id, a.clientId, a.adsetId, a.ruleId, a.ruleType, a.severity, a.firstSeen, a.lastSeen, a.status,
          JSON.stringify(a.observed), JSON.stringify(a.shownObserved), a.headline, a.snoozedUntil, a.cleanDays,
        ],
      );
    },
    resolveAlert: (id) => setStatus(id, 'resolved', null),
    acknowledgeAlert: (id) => setStatus(id, 'acknowledged', null),
    snoozeAlert: (id, until) => setStatus(id, 'snoozed', until),

    saveRun: async (r) => {
      await db.query(
        `INSERT INTO runs (id, period_key, check_date, started_at, finished_at, status, clients_checked, clients_failed, agency_id)
         VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET finished_at = EXCLUDED.finished_at, status = EXCLUDED.status,
           clients_checked = EXCLUDED.clients_checked, clients_failed = EXCLUDED.clients_failed`,
        [r.id, r.checkDate, r.startedAt, r.finishedAt, r.status, r.clientsChecked, r.clientsFailed, r.agencyId ?? null],
      );
    },
    getRun: async (id) => {
      const r = await one<RunRow>(`SELECT * FROM runs WHERE id = $1`, [id]);
      return r ? toRun(r) : undefined;
    },
    getLastRunForDate: async (checkDate) => {
      const r = await one<RunRow>(
        `SELECT * FROM runs WHERE check_date = $1 ORDER BY finished_at DESC, seq DESC LIMIT 1`,
        [checkDate],
      );
      return r ? toRun(r) : undefined;
    },
    countRunsForDate: async (checkDate) =>
      (await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM runs WHERE check_date = $1`, [checkDate]))?.n ?? 0,
    getLatestRun: async (agencyId) => {
      const r = agencyId === undefined
        ? await one<RunRow>(`SELECT * FROM runs ORDER BY check_date DESC, finished_at DESC, seq DESC LIMIT 1`)
        : await one<RunRow>(
            `SELECT * FROM runs WHERE agency_id = $1 ORDER BY check_date DESC, finished_at DESC, seq DESC LIMIT 1`,
            [agencyId],
          );
      return r ? toRun(r) : undefined;
    },
    addRunEvent: async (e) => {
      await db.query(`INSERT INTO run_events (run_id, level, message, detail) VALUES ($1, $2, $3, $4)`, [
        e.runId, e.level, e.message, e.detail,
      ]);
    },
    listRunEvents: async (runId) =>
      (await db.query<RunEventRow>(`SELECT * FROM run_events WHERE run_id = $1 ORDER BY id`, [runId])).map(toRunEvent),
    addRunItems: async (items) => {
      for (const i of items) {
        await db.query(
          `INSERT INTO run_items (run_id, alert_id, kind, client_id, adset_id, rule_type, severity, headline, observed)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
           ON CONFLICT (run_id, alert_id) DO UPDATE SET kind = EXCLUDED.kind, headline = EXCLUDED.headline,
             observed = EXCLUDED.observed`,
          [i.runId, i.alertId, i.kind, i.clientId, i.adsetId, i.ruleType, i.severity, i.headline, JSON.stringify(i.observed)],
        );
      }
    },
    listRunItems: async (runId) =>
      (await db.query<RunItemRow>(`SELECT * FROM run_items WHERE run_id = $1 ORDER BY seq`, [runId])).map(toRunItem),
    clearHistory: async () => {
      await db.exec(`DELETE FROM alerts; DELETE FROM run_items; DELETE FROM run_events; DELETE FROM runs;`);
    },

    // SeedWriter
    insertAgency: async (a, opts) => {
      await db.query(`INSERT INTO agency (id, name, timezone, is_sample) VALUES ($1, $2, $3, $4)`, [
        a.id, a.name, a.timezone, opts?.isSample ?? false,
      ]);
    },
    insertClient: async (c, opts) => {
      await db.query(
        `INSERT INTO clients (id, agency_id, name, slug, monthly_budget_cents, owner, is_sample)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [c.id, c.agencyId, c.name, c.slug, c.monthlyBudgetCents, c.owner, opts?.isSample ?? false],
      );
    },
    insertAdset: async (s) => {
      await db.query(
        `INSERT INTO entities (id, client_id, source, level, name, status) VALUES ($1, $2, $3, 'adset', $4, $5)`,
        [s.id, s.clientId, SOURCE_BY_PLATFORM[s.platform], s.name, s.status],
      );
    },
    insertMetrics: async (rows) => {
      for (let start = 0; start < rows.length; start += METRICS_CHUNK) {
        const chunk = rows.slice(start, start + METRICS_CHUNK);
        const params: unknown[] = [];
        const tuples = chunk.map((m) => {
          const b = params.length;
          params.push(m.adsetId, m.date, m.spendCents, m.impressions, m.clicks, m.conversions);
          return `($${b + 1}::text, $${b + 2}::text, $${b + 3}::int, $${b + 4}::int, $${b + 5}::int, $${b + 6}::int)`;
        });
        const inserted = await db.query(
          `INSERT INTO metrics_daily (client_id, source, level, entity_id, date, spend_cents, impressions, clicks, conversions)
           SELECT e.client_id, e.source, e.level, v.entity_id, v.date, v.spend, v.impressions, v.clicks, v.conversions
           FROM (VALUES ${tuples.join(', ')}) AS v(entity_id, date, spend, impressions, clicks, conversions)
           JOIN entities e ON e.id = v.entity_id
           RETURNING 1`,
          params,
        );
        if (inserted.length !== chunk.length) {
          throw new Error(`insertMetrics: ${chunk.length - inserted.length} rows refer to unknown ad sets`);
        }
      }
    },
    insertRule: async (r) => {
      await db.query(
        `INSERT INTO watch_rules (id, agency_id, client_id, rule_type, params, severity, active)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
        [r.id, r.agencyId, r.clientId, r.ruleType, JSON.stringify(r.params), r.severity, r.active],
      );
    },
    clearSampleData: async () => {
      await db.exec(
        `DELETE FROM alerts WHERE client_id IN (SELECT id FROM clients WHERE is_sample);
         DELETE FROM run_items WHERE run_id IN (SELECT id FROM runs WHERE agency_id IN (SELECT id FROM agency WHERE is_sample));
         DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE agency_id IN (SELECT id FROM agency WHERE is_sample));
         DELETE FROM runs WHERE agency_id IN (SELECT id FROM agency WHERE is_sample);
         DELETE FROM agency WHERE is_sample;`,
      );
    },
  };
  return store;
}
