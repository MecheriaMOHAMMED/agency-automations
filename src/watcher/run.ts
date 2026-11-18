// One watcher run for the agency's real accounts: sync Meta, check every watched client, store the
// run, post the digest to Slack. A client whose data could not be read is a failure in the digest,
// never a clean account (CLAUDE.md hard rule 3).
import { getConnection, recordTest, updateDetails } from '../connections/store.js';
import { safeTest, type FetchLike, type TestResult } from '../connections/types.js';
import { META_SOURCE, syncMetaAccount } from '../connectors/meta.js';
import { subDays } from '../domain/dates.js';
import { digestForRun } from '../digest/load.js';
import type { Digest } from '../digest/model.js';
import { renderSlack } from '../digest/slack.js';
import { postSlackMessage } from '../outputs/slack.js';
import { runCheck, type RunResult } from '../runner/check.js';
import type { Db } from '../store/db.js';
import { ConnectorError, type MetricsStore } from '../store/interfaces.js';
import { listLiveClients, upsertEntities, upsertRows } from '../store/live.js';
import { createPostgresStore } from '../store/postgres.js';
import { MAIN_AGENCY_ID, getMainAgency } from '../web/agency.js';
import { BUILT_BY, CONTACT_EMAIL } from '../web/contact.js';
import type { Vault } from '../web/vault.js';

export const SECRET = { metaToken: 'meta_ads.token', slackBotToken: 'slack.bot_token' } as const;
/** Days read from Meta on each run: month-to-date plus a 30-day window. */
export const SYNC_DAYS = 35;

export interface WatcherDeps {
  db: Db;
  vault: Vault;
  fetch: FetchLike;
  now: () => Date;
}

export interface WatcherOutcome {
  result: RunResult;
  digest: Digest;
  slack: TestResult | null;
}

/** Reads Meta for every watched Meta client. Returns failures by client id (reason in plain words). */
export async function syncMeta(deps: WatcherDeps, checkDate: string): Promise<Map<string, string>> {
  const failures = new Map<string, string>();
  const clients = await listLiveClients(deps.db, { source: META_SOURCE, watchedOnly: true });
  if (clients.length === 0) return failures;
  const token = await deps.vault.get(SECRET.metaToken);
  if (!token) {
    for (const c of clients) failures.set(c.id, 'Meta Ads is not connected. Open Setup, then Connect Meta Ads');
    return failures;
  }
  const from = subDays(checkDate, SYNC_DAYS);
  const to = subDays(checkDate, 1);
  const actionTypes = new Set<string>();
  let authProblem: TestResult | null = null;
  for (const c of clients) {
    try {
      const synced = await syncMetaAccount(
        { token, accountId: c.externalAccountId ?? '', clientId: c.id, from, to, conversionAction: c.conversionAction },
        deps.fetch,
      );
      await deps.db.transaction(async (tx) => {
        await upsertEntities(tx, c.id, META_SOURCE, synced.entities);
        await upsertRows(tx, c.id, META_SOURCE, synced.rows);
      });
      synced.actionTypes.forEach((t) => actionTypes.add(t));
    } catch (err) {
      const reason = err instanceof ConnectorError ? err.message : 'Meta could not be read right now. The app will try again on the next check';
      if (!(err instanceof ConnectorError)) console.error(`[watcher] Meta sync failed for ${c.id}: ${err instanceof Error ? err.message : String(err)}`);
      failures.set(c.id, reason);
      if (err instanceof ConnectorError && /token|ads_read/i.test(reason)) {
        authProblem = { ok: false, code: 'meta_token_invalid', message: reason, fix: 'Open Connections and fix Meta Ads.' };
      }
    }
  }
  await updateDetails(deps.db, 'meta_ads', { actionTypes: [...actionTypes] });
  if (authProblem) await recordTest(deps.db, 'meta_ads', authProblem, deps.now());
  else if (failures.size < clients.length) {
    await deps.db.query(`UPDATE connections SET last_sync_at = $1 WHERE id = 'meta_ads'`, [deps.now().toISOString()]);
  }
  return failures;
}

/** The agency's data, where a client that failed to sync throws ConnectorError when the check reads it. */
export function withFailures(source: MetricsStore, failures: ReadonlyMap<string, string>): MetricsStore {
  return {
    listClients: () => source.listClients(),
    listAdsets: async (clientId) => {
      const reason = failures.get(clientId);
      if (reason) throw new ConnectorError(clientId, reason);
      return source.listAdsets(clientId);
    },
    getMetrics: (adsetId, from, to) => source.getMetrics(adsetId, from, to),
  };
}

/** Sync, check, store and (when Slack is connected) post. */
export async function runWatcher(
  deps: WatcherDeps, opts: { checkDate: string; runId?: string },
): Promise<WatcherOutcome> {
  const store = createPostgresStore(deps.db);
  const agency = await getMainAgency(deps.db);
  const failures = await syncMeta(deps, opts.checkDate);

  const result = await runCheck(
    {
      source: withFailures(store.forAgency(MAIN_AGENCY_ID), failures),
      alerts: store,
      rules: await store.listRules(MAIN_AGENCY_ID),
      timestamp: () => deps.now().toISOString(),
      agencyId: MAIN_AGENCY_ID,
      currency: agency?.currency ?? 'USD',
      ...(opts.runId ? { runId: opts.runId } : {}),
    },
    opts.checkDate,
  );
  const digest = await digestForRun(store, result.run, false);
  const slack = await postDigest(deps, digest, result.run.id);
  return { result, digest, slack };
}

/** Posts the digest when Slack is connected with a channel. Failures are recorded, never thrown. */
export async function postDigest(deps: WatcherDeps, digest: Digest, runId: string): Promise<TestResult | null> {
  const conn = await getConnection(deps.db, 'slack');
  const channelId = conn?.details.channelId as string | undefined;
  const token = await deps.vault.get(SECRET.slackBotToken);
  if (!conn || !channelId || !token) return null;
  const message = renderSlack(digest);
  const agency = await deps.db.query<{ contact_line_enabled: boolean }>(`SELECT contact_line_enabled FROM agency WHERE id = $1`, [MAIN_AGENCY_ID]);
  if (agency[0]?.contact_line_enabled !== false) {
    message.blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: `${BUILT_BY} · ${CONTACT_EMAIL}` }] });
  }
  const { result, raw } = await safeTest('posting the digest to Slack', () =>
    postSlackMessage(token, channelId, message, deps.fetch, String(conn.details.channelName ?? '')));
  if (raw) console.error(`[watcher] Slack post failed: ${raw}`);
  if (!result.ok) {
    await recordTest(deps.db, 'slack', result, deps.now());
    await deps.db.query(`INSERT INTO run_events (run_id, level, message, detail) VALUES ($1, 'warn', $2, NULL)`, [
      runId, `Could not post to Slack: ${result.message}`,
    ]);
  }
  return result;
}
