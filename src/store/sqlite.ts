// SQLite implementation of the store interfaces, with schema migration on open.
import Database from 'better-sqlite3';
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
import type { AlertStore, MetricsStore, RuleStore, SeedWriter } from './interfaces.js';

export type SqliteStore = MetricsStore &
  RuleStore &
  AlertStore &
  SeedWriter & {
    readonly db: Database.Database;
    close(): void;
    /** Run several writes atomically. */
    transaction<T>(fn: () => T): T;
  };

// Each entry upgrades the schema by one version. Never edit a shipped entry; append a new one.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE agencies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    timezone TEXT NOT NULL
  );
  CREATE TABLE clients (
    id TEXT PRIMARY KEY,
    agency_id TEXT NOT NULL REFERENCES agencies(id),
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    monthly_budget_cents INTEGER NOT NULL,
    owner TEXT NOT NULL
  );
  CREATE TABLE adsets (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id),
    name TEXT NOT NULL,
    platform TEXT NOT NULL CHECK (platform IN ('meta', 'google_ads')),
    status TEXT NOT NULL CHECK (status IN ('active', 'paused'))
  );
  CREATE TABLE metrics_daily (
    adset_id TEXT NOT NULL REFERENCES adsets(id),
    date TEXT NOT NULL,
    spend_cents INTEGER NOT NULL,
    impressions INTEGER NOT NULL,
    clicks INTEGER NOT NULL,
    conversions INTEGER NOT NULL,
    PRIMARY KEY (adset_id, date)
  );
  CREATE TABLE watch_rules (
    id TEXT PRIMARY KEY,
    agency_id TEXT NOT NULL REFERENCES agencies(id),
    client_id TEXT NULL REFERENCES clients(id),
    rule_type TEXT NOT NULL,
    params TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('high', 'medium')),
    active INTEGER NOT NULL
  );
  CREATE TABLE alerts (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    adset_id TEXT NULL,
    rule_id TEXT NOT NULL,
    rule_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'acknowledged', 'snoozed', 'resolved')),
    observed TEXT NOT NULL,
    shown_observed TEXT NOT NULL,
    headline TEXT NOT NULL,
    snoozed_until TEXT NULL,
    clean_days INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX alerts_by_key ON alerts (client_id, rule_type, adset_id, status);
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    check_date TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    status TEXT NOT NULL,
    clients_checked INTEGER NOT NULL,
    clients_failed INTEGER NOT NULL
  );
  CREATE TABLE run_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL,
    level TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT NULL
  );
  CREATE TABLE run_items (
    run_id TEXT NOT NULL,
    alert_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('new', 'reshown', 'suppressed')),
    client_id TEXT NOT NULL,
    adset_id TEXT NULL,
    rule_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    headline TEXT NOT NULL,
    observed TEXT NOT NULL,
    PRIMARY KEY (run_id, alert_id)
  );
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

function migrate(db: Database.Database): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current > MIGRATIONS.length) {
    throw new Error(`Database schema v${current} is newer than this build (v${MIGRATIONS.length})`);
  }
  for (let v = current; v < MIGRATIONS.length; v++) {
    const sql = MIGRATIONS[v]!;
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

// --- row shapes and mappers ---

interface AgencyRow { id: string; name: string; timezone: string }
interface ClientRow {
  id: string; agency_id: string; name: string; slug: string;
  monthly_budget_cents: number; owner: string;
}
interface AdsetRow { id: string; client_id: string; name: string; platform: string; status: string }
interface MetricRow {
  adset_id: string; date: string; spend_cents: number;
  impressions: number; clicks: number; conversions: number;
}
interface RuleRow {
  id: string; agency_id: string; client_id: string | null; rule_type: string;
  params: string; severity: string; active: number;
}
interface AlertRow {
  id: string; client_id: string; adset_id: string | null; rule_id: string; rule_type: string;
  severity: string; first_seen: string; last_seen: string; status: string; observed: string;
  shown_observed: string; headline: string; snoozed_until: string | null; clean_days: number;
}
interface RunRow {
  id: string; check_date: string; started_at: string; finished_at: string; status: string;
  clients_checked: number; clients_failed: number;
}
interface RunEventRow { id: number; run_id: string; level: string; message: string; detail: string | null }
interface RunItemRow {
  run_id: string; alert_id: string; kind: string; client_id: string; adset_id: string | null;
  rule_type: string; severity: string; headline: string; observed: string;
}

const toAgency = (r: AgencyRow): Agency => ({ id: r.id, name: r.name, timezone: r.timezone });
const toClient = (r: ClientRow): Client => ({
  id: r.id, agencyId: r.agency_id, name: r.name, slug: r.slug,
  monthlyBudgetCents: r.monthly_budget_cents, owner: r.owner,
});
const toAdset = (r: AdsetRow): Adset => ({
  id: r.id, clientId: r.client_id, name: r.name,
  platform: r.platform as Platform, status: r.status as AdsetStatus,
});
const toMetric = (r: MetricRow): DailyMetric => ({
  adsetId: r.adset_id, date: r.date, spendCents: r.spend_cents,
  impressions: r.impressions, clicks: r.clicks, conversions: r.conversions,
});
const toRule = (r: RuleRow): WatchRule => ({
  id: r.id, agencyId: r.agency_id, clientId: r.client_id, ruleType: r.rule_type as RuleType,
  params: JSON.parse(r.params) as Record<string, unknown>,
  severity: r.severity as Severity, active: r.active === 1,
});
const toAlert = (r: AlertRow): Alert => ({
  id: r.id, clientId: r.client_id, adsetId: r.adset_id, ruleId: r.rule_id,
  ruleType: r.rule_type as RuleType, severity: r.severity as Severity,
  firstSeen: r.first_seen, lastSeen: r.last_seen, status: r.status as AlertStatus,
  observed: JSON.parse(r.observed) as Observed,
  shownObserved: JSON.parse(r.shown_observed) as Observed,
  headline: r.headline, snoozedUntil: r.snoozed_until, cleanDays: r.clean_days,
});
const toRun = (r: RunRow): Run => ({
  id: r.id, checkDate: r.check_date, startedAt: r.started_at, finishedAt: r.finished_at,
  status: r.status as RunStatus, clientsChecked: r.clients_checked, clientsFailed: r.clients_failed,
});
const toRunEvent = (r: RunEventRow): RunEvent => ({
  id: r.id, runId: r.run_id, level: r.level as EventLevel, message: r.message, detail: r.detail,
});
const toRunItem = (r: RunItemRow): RunItem => ({
  runId: r.run_id, alertId: r.alert_id, kind: r.kind as RunItemKind, clientId: r.client_id,
  adsetId: r.adset_id, ruleType: r.rule_type as RuleType, severity: r.severity as Severity,
  headline: r.headline, observed: JSON.parse(r.observed) as Observed,
});

const LIVE = `('open', 'acknowledged', 'snoozed')`;

/** Opens (or creates) a SQLite store at `path`. Use ':memory:' for tests. */
export function openSqliteStore(path: string): SqliteStore {
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  if (path !== ':memory:') db.pragma('journal_mode = WAL');
  migrate(db);

  const q = {
    listAgencies: db.prepare(`SELECT * FROM agencies ORDER BY id`),
    getAgency: db.prepare(`SELECT * FROM agencies WHERE id = ?`),
    listClients: db.prepare(`SELECT * FROM clients ORDER BY rowid`),
    listAdsets: db.prepare(`SELECT * FROM adsets WHERE client_id = ? ORDER BY rowid`),
    getMetrics: db.prepare(
      `SELECT * FROM metrics_daily WHERE adset_id = ? AND date >= ? AND date <= ? ORDER BY date`,
    ),
    listRules: db.prepare(`SELECT * FROM watch_rules WHERE agency_id = ? ORDER BY rowid`),

    getAlert: db.prepare(`SELECT * FROM alerts WHERE id = ?`),
    listAlerts: db.prepare(`SELECT * FROM alerts ORDER BY rowid`),
    listLive: db.prepare(`SELECT * FROM alerts WHERE status IN ${LIVE} ORDER BY rowid`),
    listLiveByClient: db.prepare(
      `SELECT * FROM alerts WHERE status IN ${LIVE} AND client_id = ? ORDER BY rowid`,
    ),
    upsertAlert: db.prepare(`
      INSERT INTO alerts (id, client_id, adset_id, rule_id, rule_type, severity, first_seen, last_seen,
                          status, observed, shown_observed, headline, snoozed_until, clean_days)
      VALUES (@id, @client_id, @adset_id, @rule_id, @rule_type, @severity, @first_seen, @last_seen,
              @status, @observed, @shown_observed, @headline, @snoozed_until, @clean_days)
      ON CONFLICT (id) DO UPDATE SET
        client_id = excluded.client_id, adset_id = excluded.adset_id, rule_id = excluded.rule_id,
        rule_type = excluded.rule_type, severity = excluded.severity, first_seen = excluded.first_seen,
        last_seen = excluded.last_seen, status = excluded.status, observed = excluded.observed,
        shown_observed = excluded.shown_observed, headline = excluded.headline,
        snoozed_until = excluded.snoozed_until, clean_days = excluded.clean_days`),
    setStatus: db.prepare(
      `UPDATE alerts SET status = ?, snoozed_until = ? WHERE id = ? AND status IN ${LIVE}`,
    ),

    saveRun: db.prepare(`
      INSERT OR REPLACE INTO runs (id, check_date, started_at, finished_at, status, clients_checked, clients_failed)
      VALUES (@id, @check_date, @started_at, @finished_at, @status, @clients_checked, @clients_failed)`),
    getRun: db.prepare(`SELECT * FROM runs WHERE id = ?`),
    lastRunForDate: db.prepare(
      `SELECT * FROM runs WHERE check_date = ? ORDER BY finished_at DESC, rowid DESC LIMIT 1`,
    ),
    latestRun: db.prepare(`SELECT * FROM runs ORDER BY check_date DESC, finished_at DESC, rowid DESC LIMIT 1`),
    countRuns: db.prepare(`SELECT COUNT(*) AS n FROM runs WHERE check_date = ?`),
    addEvent: db.prepare(
      `INSERT INTO run_events (run_id, level, message, detail) VALUES (?, ?, ?, ?)`,
    ),
    listEvents: db.prepare(`SELECT * FROM run_events WHERE run_id = ? ORDER BY id`),
    addItem: db.prepare(`
      INSERT OR REPLACE INTO run_items (run_id, alert_id, kind, client_id, adset_id, rule_type, severity, headline, observed)
      VALUES (@run_id, @alert_id, @kind, @client_id, @adset_id, @rule_type, @severity, @headline, @observed)`),
    listItems: db.prepare(`SELECT * FROM run_items WHERE run_id = ? ORDER BY rowid`),

    insertAgency: db.prepare(`INSERT INTO agencies (id, name, timezone) VALUES (?, ?, ?)`),
    insertClient: db.prepare(
      `INSERT INTO clients (id, agency_id, name, slug, monthly_budget_cents, owner) VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    insertAdset: db.prepare(
      `INSERT INTO adsets (id, client_id, name, platform, status) VALUES (?, ?, ?, ?, ?)`,
    ),
    insertMetric: db.prepare(
      `INSERT INTO metrics_daily (adset_id, date, spend_cents, impressions, clicks, conversions) VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    insertRule: db.prepare(
      `INSERT INTO watch_rules (id, agency_id, client_id, rule_type, params, severity, active) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
  };

  const transaction = <T>(fn: () => T): T => db.transaction(fn)();

  const setStatus = (id: string, status: AlertStatus, snoozedUntil: string | null): boolean =>
    q.setStatus.run(status, snoozedUntil, id).changes > 0;

  return {
    db,
    close: () => void db.close(),
    transaction,

    // MetricsStore
    listClients: () => (q.listClients.all() as ClientRow[]).map(toClient),
    listAdsets: (clientId) => (q.listAdsets.all(clientId) as AdsetRow[]).map(toAdset),
    getMetrics: (adsetId, from, to) =>
      (q.getMetrics.all(adsetId, from, to) as MetricRow[]).map(toMetric),

    // RuleStore
    listAgencies: () => (q.listAgencies.all() as AgencyRow[]).map(toAgency),
    getAgency: (id) => {
      const row = q.getAgency.get(id) as AgencyRow | undefined;
      return row ? toAgency(row) : undefined;
    },
    listRules: (agencyId) => (q.listRules.all(agencyId) as RuleRow[]).map(toRule),

    // AlertStore
    getAlert: (id) => {
      const row = q.getAlert.get(id) as AlertRow | undefined;
      return row ? toAlert(row) : undefined;
    },
    listAlerts: () => (q.listAlerts.all() as AlertRow[]).map(toAlert),
    listLiveAlerts: (clientId) =>
      ((clientId === undefined ? q.listLive.all() : q.listLiveByClient.all(clientId)) as AlertRow[]).map(
        toAlert,
      ),
    upsertAlert: (a) =>
      void q.upsertAlert.run({
        id: a.id, client_id: a.clientId, adset_id: a.adsetId, rule_id: a.ruleId,
        rule_type: a.ruleType, severity: a.severity, first_seen: a.firstSeen, last_seen: a.lastSeen,
        status: a.status, observed: JSON.stringify(a.observed),
        shown_observed: JSON.stringify(a.shownObserved), headline: a.headline,
        snoozed_until: a.snoozedUntil, clean_days: a.cleanDays,
      }),
    resolveAlert: (id) => setStatus(id, 'resolved', null),
    acknowledgeAlert: (id) => setStatus(id, 'acknowledged', null),
    snoozeAlert: (id, until) => setStatus(id, 'snoozed', until),

    saveRun: (r) =>
      void q.saveRun.run({
        id: r.id, check_date: r.checkDate, started_at: r.startedAt, finished_at: r.finishedAt,
        status: r.status, clients_checked: r.clientsChecked, clients_failed: r.clientsFailed,
      }),
    getRun: (id) => {
      const row = q.getRun.get(id) as RunRow | undefined;
      return row ? toRun(row) : undefined;
    },
    getLastRunForDate: (checkDate) => {
      const row = q.lastRunForDate.get(checkDate) as RunRow | undefined;
      return row ? toRun(row) : undefined;
    },
    getLatestRun: () => {
      const row = q.latestRun.get() as RunRow | undefined;
      return row ? toRun(row) : undefined;
    },
    countRunsForDate: (checkDate) => (q.countRuns.get(checkDate) as { n: number }).n,
    addRunEvent: (e) => void q.addEvent.run(e.runId, e.level, e.message, e.detail),
    listRunEvents: (runId) => (q.listEvents.all(runId) as RunEventRow[]).map(toRunEvent),
    addRunItems: (items) =>
      transaction(() => {
        for (const i of items) {
          q.addItem.run({
            run_id: i.runId, alert_id: i.alertId, kind: i.kind, client_id: i.clientId,
            adset_id: i.adsetId, rule_type: i.ruleType, severity: i.severity,
            headline: i.headline, observed: JSON.stringify(i.observed),
          });
        }
      }),
    listRunItems: (runId) => (q.listItems.all(runId) as RunItemRow[]).map(toRunItem),
    clearHistory: () =>
      transaction(() => {
        db.exec(`DELETE FROM alerts; DELETE FROM runs; DELETE FROM run_items; DELETE FROM run_events;`);
      }),

    // SeedWriter
    insertAgency: (a) => void q.insertAgency.run(a.id, a.name, a.timezone),
    insertClient: (c) =>
      void q.insertClient.run(c.id, c.agencyId, c.name, c.slug, c.monthlyBudgetCents, c.owner),
    insertAdset: (s) => void q.insertAdset.run(s.id, s.clientId, s.name, s.platform, s.status),
    insertMetrics: (rows) =>
      transaction(() => {
        for (const m of rows) {
          q.insertMetric.run(m.adsetId, m.date, m.spendCents, m.impressions, m.clicks, m.conversions);
        }
      }),
    insertRule: (r) =>
      void q.insertRule.run(
        r.id, r.agencyId, r.clientId, r.ruleType, JSON.stringify(r.params), r.severity, r.active ? 1 : 0,
      ),
    clearConfigAndMetrics: () =>
      transaction(() => {
        db.exec(
          `DELETE FROM metrics_daily; DELETE FROM watch_rules; DELETE FROM adsets; DELETE FROM clients; DELETE FROM agencies;`,
        );
      }),
  };
}
