// Meta Ads (Graph API, read-only). Phase 8: the connection test, which also lists the ad accounts the
// token can see. Daily insights sync arrives in Phase 9.
import { fail, type FetchLike, type TestResult } from '../connections/types.js';

export const GRAPH_VERSION = 'v23.0';
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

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

/** Checks the token and lists the ad accounts it can read. */
export async function testMeta(token: string, fetchImpl: FetchLike): Promise<TestResult> {
  const trimmed = token.trim();
  if (trimmed.length < 20 || /\s/.test(trimmed)) return fail('meta_token_invalid');
  const accounts: MetaAdAccount[] = [];
  let url: string | null = `${GRAPH_BASE}/me/adaccounts?fields=name,account_id&limit=200`;
  for (let page = 0; url && page < 20; page++) {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${trimmed}` } });
    const body = (await res.json()) as GraphError & {
      data?: { id: string; name?: string; account_id?: string }[];
      paging?: { next?: string };
    };
    if (!res.ok || body.error) {
      const mapped = mapMetaError(body);
      if (mapped) return mapped;
      throw new Error(`Meta returned HTTP ${res.status}`);
    }
    for (const a of body.data ?? []) accounts.push({ id: a.id, name: a.name ?? a.account_id ?? a.id });
    url = body.paging?.next ?? null;
  }
  if (accounts.length === 0) return fail('meta_no_ad_accounts');
  return { ok: true, summary: summariseAccounts(accounts), details: { accounts } };
}
