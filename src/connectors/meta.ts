// Meta Ads (Graph API, read-only: ads_read). The connection test lists the ad accounts the token can
// see; the sync reads ad sets and daily ad set insights into metrics_daily.
import { describeError } from '../connections/errors.js';
import { fail, type FetchLike, type TestResult } from '../connections/types.js';
import { compareDates, range } from '../domain/dates.js';
import { ConnectorError } from '../store/interfaces.js';

export const GRAPH_VERSION = 'v23.0';
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const META_SOURCE = 'meta_ads';

/**
 * Default conversion: the first of these action types present on a row (they overlap, so only one
 * is counted). A client can name a different action type on the Clients page.
 */
export const DEFAULT_CONVERSION_ACTIONS = [
  'omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase',
  'lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'complete_registration',
];

const ACTIVE_STATUSES = new Set(['ACTIVE', 'IN_PROCESS', 'WITH_ISSUES']);
const GONE_STATUSES = new Set(['DELETED', 'ARCHIVED']);
const MAX_PAGES = 50;

interface GraphError {
  error?: { code?: number; error_subcode?: number; message?: string; type?: string };
}

export interface MetaAdAccount {
  id: string;
  name: string;
}

/** Maps a Graph API error body to a catalogue result, or null when it isn't one we know. */
export function mapMetaError(body: GraphError): TestResult | null {
  const e = body.error;
  if (!e) return null;
  if (e.code === 190) return fail(e.error_subcode === 463 ? 'meta_token_expired' : 'meta_token_invalid');
  if (e.code === 10 || (typeof e.code === 'number' && e.code >= 200 && e.code < 300)) return fail('meta_missing_ads_read');
  if ([4, 17, 32, 613, 80004].includes(e.code ?? -1)) return fail('meta_rate_limited');
  return null;
}

export function summariseAccounts(accounts: MetaAdAccount[]): string {
  const names = accounts.slice(0, 3).map((a) => a.name);
  const more = accounts.length > 3 ? `, and ${accounts.length - 3} more` : '';
  return `Found ${accounts.length} ad account${accounts.length === 1 ? '' : 's'}: ${names.join(', ')}${more}.`;
}

/** GETs every page of a Graph edge. Known errors are returned as a catalogue result. */
async function getAll<T>(fetchImpl: FetchLike, token: string, firstUrl: string): Promise<T[] | TestResult> {
  const out: T[] = [];
  let url: string | null = firstUrl;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    const body = (await res.json()) as GraphError & { data?: T[]; paging?: { next?: string } };
    if (!res.ok || body.error) {
      const mapped = mapMetaError(body);
      if (mapped) return mapped;
      throw new Error(`Meta returned HTTP ${res.status}`);
    }
    out.push(...(body.data ?? []));
    url = body.paging?.next ?? null;
  }
  return out;
}

/** Checks the token and lists the ad accounts it can read. */
export async function testMeta(token: string, fetchImpl: FetchLike): Promise<TestResult> {
  const trimmed = token.trim();
  if (trimmed.length < 20 || /\s/.test(trimmed)) return fail('meta_token_invalid');
  const rows = await getAll<{ id: string; name?: string; account_id?: string }>(
    fetchImpl, trimmed, `${GRAPH_BASE}/me/adaccounts?fields=name,account_id&limit=200`,
  );
  if (!Array.isArray(rows)) return rows;
  const accounts = rows.map((a) => ({ id: a.id, name: a.name ?? a.account_id ?? a.id }));
  if (accounts.length === 0) return fail('meta_no_ad_accounts');
  return { ok: true, summary: summariseAccounts(accounts), details: { accounts } };
}

// ---------- Sync ----------

export interface SyncedEntity {
  id: string;          // our id: meta:<adset id>
  externalId: string;  // Meta ad set id
  name: string;
  status: 'active' | 'paused';
  startedOn: string | null;
}

export interface SyncedRow {
  entityId: string;
  date: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

export interface MetaSyncResult {
  entities: SyncedEntity[];
  rows: SyncedRow[];
  /** Action types seen, so the Clients page can offer them. */
  actionTypes: string[];
}

export const metaEntityId = (adsetId: string): string => `meta:${adsetId}`;

interface InsightRow {
  adset_id: string;
  date_start: string;
  spend?: string;
  impressions?: string;
  inline_link_clicks?: string;
  actions?: { action_type: string; value: string }[];
}

/** Conversions on one row: the client's chosen action type, or the first default type present. */
export function conversionsOf(actions: InsightRow['actions'], chosen: string | null): number {
  const list = actions ?? [];
  const pick = (type: string) => list.find((a) => a.action_type === type);
  const hit = chosen ? pick(chosen) : DEFAULT_CONVERSION_ACTIONS.map(pick).find((a) => a !== undefined);
  return hit ? Math.round(Number(hit.value) || 0) : 0;
}

const toCents = (v: string | undefined): number => Math.round((Number(v) || 0) * 100);
const toInt = (v: string | undefined): number => Math.round(Number(v) || 0);

/**
 * Reads one ad account's ad sets and daily ad set results from `from` to `to`. Meta returns no row
 * for a day without delivery, so every live ad set gets a zero row for each such day from the day
 * it was created; that is what lets "no delivery" fire. Errors become ConnectorError with the
 * catalogue wording, so the digest says what to fix.
 */
export async function syncMetaAccount(
  opts: { token: string; accountId: string; clientId: string; from: string; to: string; conversionAction: string | null },
  fetchImpl: FetchLike,
): Promise<MetaSyncResult> {
  const { token, accountId, clientId, from, to } = opts;
  const fail = (r: TestResult): never => {
    const msg = r.ok ? 'Meta sync failed' : `${r.message} ${r.fix}`.replace(/\.\s*$/, '');
    throw new ConnectorError(clientId, msg);
  };

  const adsets = await getAll<{ id: string; name: string; effective_status?: string; created_time?: string }>(
    fetchImpl, token, `${GRAPH_BASE}/${accountId}/adsets?fields=id,name,effective_status,created_time&limit=500`,
  );
  if (!Array.isArray(adsets)) return fail(adsets);

  const timeRange = encodeURIComponent(JSON.stringify({ since: from, until: to }));
  const insights = await getAll<InsightRow>(
    fetchImpl, token,
    `${GRAPH_BASE}/${accountId}/insights?level=adset&time_increment=1&limit=500` +
      `&fields=adset_id,spend,impressions,inline_link_clicks,actions&time_range=${timeRange}`,
  );
  if (!Array.isArray(insights)) return fail(insights);

  const entities: SyncedEntity[] = adsets
    .filter((a) => !GONE_STATUSES.has(a.effective_status ?? ''))
    .map((a) => ({
      id: metaEntityId(a.id),
      externalId: a.id,
      name: a.name,
      status: ACTIVE_STATUSES.has(a.effective_status ?? '') ? 'active' : 'paused',
      startedOn: a.created_time ? a.created_time.slice(0, 10) : null,
    }));
  const known = new Map(entities.map((e) => [e.externalId, e]));

  const rows = new Map<string, SyncedRow>();
  const actionTypes = new Set<string>();
  for (const r of insights) {
    const entity = known.get(r.adset_id);
    if (!entity) continue; // deleted or archived ad set
    for (const a of r.actions ?? []) actionTypes.add(a.action_type);
    rows.set(`${entity.id}|${r.date_start}`, {
      entityId: entity.id, date: r.date_start, spendCents: toCents(r.spend), impressions: toInt(r.impressions),
      clicks: toInt(r.inline_link_clicks), conversions: conversionsOf(r.actions, opts.conversionAction),
    });
  }

  // Zero rows for days without delivery, from the ad set's creation day (or `from`) to `to`.
  for (const e of entities) {
    const start = e.startedOn && compareDates(e.startedOn, from) > 0 ? e.startedOn : from;
    if (compareDates(start, to) > 0) continue;
    for (const date of range(start, to)) {
      const key = `${e.id}|${date}`;
      if (!rows.has(key)) rows.set(key, { entityId: e.id, date, spendCents: 0, impressions: 0, clicks: 0, conversions: 0 });
    }
  }

  return { entities, rows: [...rows.values()], actionTypes: [...actionTypes].sort() };
}

/** Plain reason for a failed client in the digest. */
export const metaFailureReason = (code: Parameters<typeof describeError>[0]): string => {
  const e = describeError(code);
  return `${e.message} ${e.fix}`.replace(/\.\s*$/, '');
};
