// SPEC section 8: one run for one check date. The data source is injectable so tests can fail it.
import { createHash } from 'node:crypto';
import { isValidDate, monthStart, subDays } from '../domain/dates.js';
import type { Adset, Alert, Client, DailyMetric, Run, RunItem, RunStatus, WatchRule } from '../domain/types.js';
import { evaluateClient, type EngineHit, type SkippedRule } from '../rules/index.js';
import type { AlertStore, MetricsStore } from '../store/interfaces.js';
import { alertKey, reconcile, type ReconcileItem } from './dedupe.js';

export interface RunDeps {
  /** Where ad data comes from: the store, or ad-platform connectors. */
  source: MetricsStore;
  alerts: AlertStore;
  rules: readonly WatchRule[];
  /** Wall-clock timestamp for run bookkeeping only. Never used in evaluation. */
  timestamp: () => string;
  /** Recorded on the run so the app can tell the agency's runs from the sample agency's. */
  agencyId?: string;
  /** Agency currency for headlines (default USD). */
  currency?: string;
  /** Use this id for the run (a scheduled run claims its id first). */
  runId?: string;
}

export interface FailedClient {
  clientId: string;
  clientName: string;
  reason: string;
}

export interface RunResult {
  run: Run;
  /** Every client known to the run, in source order. Empty when the client list itself failed. */
  clients: Client[];
  adsets: Adset[];
  failed: FailedClient[];
  items: ReconcileItem[];
  skipped: SkippedRule[];
}

/** Detail JSON stored on run_events, read back when a digest is re-rendered. */
export type RunEventDetail =
  | { kind: 'client_failed'; clientId: string; clientName: string; reason: string }
  | { kind: 'clients_unavailable'; reason: string }
  | { kind: 'rule_skipped'; ruleId: string; ruleType: string; clientId: string; reason: string };

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Earliest date any rule may need, so each ad set is read once. */
function dataFrom(checkDate: string, rules: readonly WatchRule[]): string {
  let span = 7; // budget_pace's 7-day average
  for (const r of rules) {
    for (const key of ['window_days', 'days']) {
      const v = r.params[key];
      if (typeof v === 'number' && Number.isInteger(v) && v > span) span = v;
    }
  }
  const windowStart = subDays(checkDate, span);
  const ms = monthStart(checkDate);
  return ms < windowStart ? ms : windowStart;
}

/** Short stable ids for new alerts: the first 4+ hex chars of a hash of the alert key and first-seen date. */
async function allocateIds(
  checkDate: string,
  hits: readonly EngineHit[],
  liveKeys: ReadonlySet<string>,
  alerts: AlertStore,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const hit of hits) {
    const key = alertKey(hit);
    if (liveKeys.has(key) || ids.has(key)) continue;
    const hex = createHash('sha256').update(`${key}|${checkDate}`).digest('hex');
    let id: string | undefined;
    for (let len = 4; len <= hex.length && !id; len++) {
      const candidate = hex.slice(0, len);
      if (!used.has(candidate) && !(await alerts.getAlert(candidate))) id = candidate;
    }
    if (!id) throw new Error('Could not allocate an alert id');
    used.add(id);
    ids.set(key, id);
  }
  return ids;
}

export async function runCheck(deps: RunDeps, checkDate: string): Promise<RunResult> {
  if (!isValidDate(checkDate)) throw new Error(`Invalid check date "${checkDate}", expected YYYY-MM-DD`);
  const startedAt = deps.timestamp();
  const yesterday = subDays(checkDate, 1);
  const from = dataFrom(checkDate, deps.rules);
  const runId = deps.runId ?? `${checkDate}-${String((await deps.alerts.countRunsForDate(checkDate)) + 1).padStart(3, '0')}`;

  const events: RunEventDetail[] = [];
  const failed: FailedClient[] = [];
  const hits: EngineHit[] = [];
  const skipped: SkippedRule[] = [];
  const checkedIds = new Set<string>();
  const allAdsets: Adset[] = [];

  let clients: Client[] = [];
  try {
    clients = await deps.source.listClients();
  } catch (err) {
    events.push({ kind: 'clients_unavailable', reason: errorMessage(err) });
  }

  for (const client of clients) {
    try {
      const adsets = await deps.source.listAdsets(client.id);
      const metrics: Record<string, DailyMetric[]> = {};
      for (const a of adsets) metrics[a.id] = await deps.source.getMetrics(a.id, from, yesterday);
      allAdsets.push(...adsets);

      const hasYesterday = adsets.some((a) => metrics[a.id]!.some((r) => r.date === yesterday));
      if (!hasYesterday) {
        failed.push({ clientId: client.id, clientName: client.name, reason: `No data for ${yesterday}` });
        continue;
      }

      const evaluation = evaluateClient({ checkDate, client, adsets, metrics, ...(deps.currency ? { currency: deps.currency } : {}) }, deps.rules);
      hits.push(...evaluation.hits);
      skipped.push(...evaluation.skipped);
      checkedIds.add(client.id);
    } catch (err) {
      // ConnectorError is the expected case; any other error is treated the same way so that
      // a failure is never mistaken for a clean account.
      failed.push({ clientId: client.id, clientName: client.name, reason: errorMessage(err) });
    }
  }

  for (const f of failed) events.push({ kind: 'client_failed', ...f });
  for (const s of skipped) events.push({ kind: 'rule_skipped', ...s });

  // Only alerts of clients that were actually checked take part; a failed client's alerts stay as they were.
  const live = (await deps.alerts.listLiveAlerts()).filter((a) => checkedIds.has(a.clientId));
  const ids = await allocateIds(checkDate, hits, new Set(live.map(alertKey)), deps.alerts);
  const { changed, items } = reconcile({ checkDate, hits, live, newId: (hit) => ids.get(alertKey(hit))! });

  let status: RunStatus = 'ok';
  if (checkedIds.size === 0) status = 'failed';
  else if (failed.length > 0) status = 'partial';

  const run: Run = {
    id: runId,
    checkDate,
    startedAt,
    finishedAt: deps.timestamp(),
    status,
    clientsChecked: checkedIds.size,
    clientsFailed: failed.length,
    ...(deps.agencyId ? { agencyId: deps.agencyId } : {}),
  };

  const runItems: RunItem[] = items.map(({ alert, kind }) => toRunItem(runId, alert, kind));
  await deps.alerts.transaction((store) => persist(store, run, changed, runItems, events));

  return { run, clients, adsets: allAdsets, failed, items, skipped };
}

function toRunItem(runId: string, a: Alert, kind: RunItem['kind']): RunItem {
  return {
    runId, alertId: a.id, kind, clientId: a.clientId, adsetId: a.adsetId,
    ruleType: a.ruleType, severity: a.severity, headline: a.headline, observed: a.observed,
  };
}

async function persist(
  store: AlertStore, run: Run, changed: Alert[], items: RunItem[], events: RunEventDetail[],
): Promise<void> {
  for (const a of changed) await store.upsertAlert(a);
  await store.saveRun(run);
  await store.addRunItems(items);
  for (const e of events) {
    await store.addRunEvent({ runId: run.id, level: 'error', message: eventMessage(e), detail: JSON.stringify(e) });
  }
}

function eventMessage(e: RunEventDetail): string {
  switch (e.kind) {
    case 'client_failed':
      return `Could not check ${e.clientName}`;
    case 'clients_unavailable':
      return 'Could not list accounts';
    case 'rule_skipped':
      return `Rule skipped: ${e.ruleType}`;
  }
}

export function parseEventDetail(detail: string | null): RunEventDetail | null {
  if (!detail) return null;
  try {
    const v = JSON.parse(detail) as { kind?: unknown };
    return typeof v.kind === 'string' ? (v as RunEventDetail) : null;
  } catch {
    return null;
  }
}
