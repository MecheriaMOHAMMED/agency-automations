// Storage contracts. The runner depends only on these, so SQLite can be swapped for Postgres
// (or a live ad-platform connector for MetricsStore) without touching rule or runner code.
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
  listClients(): Client[];
  listAdsets(clientId: string): Adset[];
  /** Rows for one ad set from `from` to `to`, inclusive, ordered by date. */
  getMetrics(adsetId: string, from: string, to: string): DailyMetric[];
}

/** Agency configuration: the agency itself and its watch rules. */
export interface RuleStore {
  getAgency(agencyId: string): Agency | undefined;
  listAgencies(): Agency[];
  /** All rules of an agency: defaults (clientId null) and client overrides. */
  listRules(agencyId: string): WatchRule[];
}

/** Alert lifecycle and run history. */
export interface AlertStore {
  getAlert(id: string): Alert | undefined;
  /** Alerts in status open, acknowledged or snoozed. Optionally for one client. */
  listLiveAlerts(clientId?: string): Alert[];
  listAlerts(): Alert[];
  /** Insert or replace an alert by id. */
  upsertAlert(alert: Alert): void;
  resolveAlert(id: string): boolean;
  acknowledgeAlert(id: string): boolean;
  snoozeAlert(id: string, until: string): boolean;

  saveRun(run: Run): void;
  getRun(id: string): Run | undefined;
  /** The most recently finished run for a check date. */
  getLastRunForDate(checkDate: string): Run | undefined;
  countRunsForDate(checkDate: string): number;
  /** The run with the latest check date (most recent if several). */
  getLatestRun(): Run | undefined;
  addRunEvent(event: RunEvent): void;
  listRunEvents(runId: string): RunEvent[];
  addRunItems(items: RunItem[]): void;
  listRunItems(runId: string): RunItem[];

  /** Clears alerts, runs, run items and run events (`check --fresh`). */
  clearHistory(): void;
}

/** Writes used by the seed. Not part of the runner's view. */
export interface SeedWriter {
  insertAgency(agency: Agency): void;
  insertClient(client: Client): void;
  insertAdset(adset: Adset): void;
  insertMetrics(rows: DailyMetric[]): void;
  insertRule(rule: WatchRule): void;
  /** Removes all agency, client, ad set, metric and rule rows. */
  clearConfigAndMetrics(): void;
}
