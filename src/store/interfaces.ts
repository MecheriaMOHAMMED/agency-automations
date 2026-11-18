// Storage contracts. The runner depends only on these, so the store (Postgres, PGlite in tests) or
// a live ad-platform connector for MetricsStore can change without touching rule or runner code.
import type {
  Adset,
  Agency,
  Alert,
  Client,
  DailyMetric,
  Run,
  RunEvent,
  RunItem,
  WatchRule,
} from '../domain/types.js';

/** Thrown by a data source when one client's data cannot be loaded. The runner catches it per client. */
export class ConnectorError extends Error {
  readonly clientId: string;
  constructor(clientId: string, message: string) {
    super(message);
    this.name = 'ConnectorError';
    this.clientId = clientId;
  }
}

/** Read-only view of ad data. */
export interface MetricsStore {
  listClients(): Promise<Client[]>;
  /** Watched ad sets of a client, in a stable order. */
  listAdsets(clientId: string): Promise<Adset[]>;
  /** Rows for one ad set from `from` to `to`, inclusive, ordered by date. */
  getMetrics(adsetId: string, from: string, to: string): Promise<DailyMetric[]>;
}

/** Agency configuration: the agency itself and its watch rules. */
export interface RuleStore {
  getAgency(agencyId: string): Promise<Agency | undefined>;
  listAgencies(): Promise<Agency[]>;
  /** All rules of an agency: defaults (clientId null) and client overrides. */
  listRules(agencyId: string): Promise<WatchRule[]>;
}

/** Alert lifecycle and run history. */
export interface AlertStore {
  getAlert(id: string): Promise<Alert | undefined>;
  /** Alerts in status open, acknowledged or snoozed. Optionally for one client. */
  listLiveAlerts(clientId?: string): Promise<Alert[]>;
  listAlerts(): Promise<Alert[]>;
  /** Insert or replace an alert by id. */
  upsertAlert(alert: Alert): Promise<void>;
  resolveAlert(id: string): Promise<boolean>;
  acknowledgeAlert(id: string): Promise<boolean>;
  snoozeAlert(id: string, until: string): Promise<boolean>;

  saveRun(run: Run): Promise<void>;
  getRun(id: string): Promise<Run | undefined>;
  /** The most recently finished run for a check date. */
  getLastRunForDate(checkDate: string): Promise<Run | undefined>;
  countRunsForDate(checkDate: string): Promise<number>;
  /** The run with the latest check date (most recent if several). */
  getLatestRun(agencyId?: string): Promise<Run | undefined>;
  addRunEvent(event: RunEvent): Promise<void>;
  listRunEvents(runId: string): Promise<RunEvent[]>;
  addRunItems(items: RunItem[]): Promise<void>;
  listRunItems(runId: string): Promise<RunItem[]>;

  /** Clears alerts, runs, run items and run events (`check --fresh`). */
  clearHistory(): Promise<void>;
  /** Runs `fn` atomically against a store bound to one transaction. */
  transaction<T>(fn: (store: AlertStore) => Promise<T>): Promise<T>;
}

/** Writes used by the sample-data seed. Not part of the runner's view. */
export interface SeedWriter {
  insertAgency(agency: Agency, opts?: { isSample?: boolean }): Promise<void>;
  insertClient(client: Client, opts?: { isSample?: boolean }): Promise<void>;
  insertAdset(adset: Adset): Promise<void>;
  /** Inserts rows for known ad sets. Throws on a duplicate row or an unknown ad set. */
  insertMetrics(rows: DailyMetric[]): Promise<void>;
  insertRule(rule: WatchRule): Promise<void>;
  /** Removes the sample agency and everything attached to it. Real data is never touched. */
  clearSampleData(): Promise<void>;
}
