// Fixtures for the live watcher: the demo dataset served as a fake Meta Graph API (no rows for
// days without delivery, paginated) and as Google Ads Script payloads, plus a live agency setup.
import type { FetchLike } from '../src/connections/types.js';
import { recordTest, updateDetails } from '../src/connections/store.js';
import type { DailyMetric, RuleType } from '../src/domain/types.js';
import { range } from '../src/domain/dates.js';
import { ADSETS, CLIENTS, DATA_FROM, RULES } from '../src/seed/fixtures.js';
import { generateMetrics } from '../src/seed/generate.js';
import type { Db } from '../src/store/db.js';
import { updateClientSettings, upsertDiscoveredClient } from '../src/store/live.js';
import { MAIN_AGENCY_ID, saveMainAgency } from '../src/web/agency.js';
import { createVault, type Vault } from '../src/web/vault.js';
import type { WatcherDeps } from '../src/watcher/run.js';

export const SECRET = 'test-app-secret-0123456789abcdef';
export const META_TOKEN = 'EAAGm0PX4ZCpsBAFAKE-test-token-for-fixtures-1234567890abcdef';
export const T0 = new Date('2026-11-16T07:00:00.000Z');

export const accountOf = (clientId: string): string => `act_${CLIENTS.findIndex((c) => c.id === clientId) + 1}`;
export const liveClientId = (clientId: string): string => `meta:${accountOf(clientId)}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface MetaFixture {
  rows: DailyMetric[];
  /** Graph error code to return for an account (e.g. 190), keyed by act id. */
  failAccount?: Record<string, number>;
  calls: string[];
}

export function metaFixture(extraRows: DailyMetric[] = []): MetaFixture {
  const base = generateMetrics();
  const extraKeys = new Set(extraRows.map((r) => `${r.adsetId}|${r.date}`));
  return { rows: [...base.filter((r) => !extraKeys.has(`${r.adsetId}|${r.date}`)), ...extraRows], calls: [] };
}

/** Copies a baseline day (2026-11-08, or 11-10 for lc-2) to new dates, with per-ad-set overrides. */
export function extraDays(from: string, to: string, overrides: Record<string, Partial<DailyMetric>> = {}): DailyMetric[] {
  const base = generateMetrics();
  const out: DailyMetric[] = [];
  for (const a of ADSETS) {
    const t = base.find((r) => r.adsetId === a.id && r.date === '2026-11-08') ?? base.find((r) => r.adsetId === a.id && r.date === '2026-11-10')!;
    for (const date of range(from, to)) out.push({ ...t, ...overrides[a.id], date });
  }
  return out;
}

const PAGE = 40;

/** A fetch that answers like the Graph API for the demo accounts. */
export function metaFetch(fx: MetaFixture): FetchLike {
  return async (url) => {
    fx.calls.push(url);
    const u = new URL(url);
    const parts = u.pathname.split('/'); // ['', 'v23.0', 'act_1', 'insights']
    const act = parts[2]!;
    const edge = parts[3];
    if (fx.failAccount?.[act]) return json({ error: { code: fx.failAccount[act], message: 'fixture error' } }, 400);
    if (act === 'me' && edge === 'adaccounts') {
      return json({ data: CLIENTS.map((c) => ({ id: accountOf(c.id), name: c.name })) });
    }
    const client = CLIENTS[Number(act.replace('act_', '')) - 1]!;
    const adsets = ADSETS.filter((a) => a.clientId === client.id);
    if (edge === 'adsets') {
      return json({ data: adsets.map((a) => ({
        id: a.id, name: a.name, effective_status: a.status === 'active' ? 'ACTIVE' : 'PAUSED',
        created_time: `${a.startDate ?? DATA_FROM}T00:00:00+0000`,
      })) });
    }
    if (edge === 'insights') {
      const tr = JSON.parse(u.searchParams.get('time_range')!) as { since: string; until: string };
      const ids = new Set(adsets.map((a) => a.id));
      const all = fx.rows
        .filter((r) => ids.has(r.adsetId) && r.date >= tr.since && r.date <= tr.until)
        .filter((r) => r.spendCents > 0 || r.impressions > 0) // Meta returns nothing for a day without delivery
        .sort((a, b) => (a.adsetId + a.date).localeCompare(b.adsetId + b.date))
        .map((r) => ({
          adset_id: r.adsetId, date_start: r.date, spend: (r.spendCents / 100).toFixed(2),
          impressions: String(r.impressions), inline_link_clicks: String(r.clicks),
          actions: r.conversions > 0 ? [{ action_type: 'purchase', value: String(r.conversions) }, { action_type: 'link_click', value: '1' }] : [],
        }));
      const after = Number(u.searchParams.get('after') ?? '0');
      const page = all.slice(after, after + PAGE);
      const next = after + PAGE < all.length ? `${url.split('&after=')[0]}&after=${after + PAGE}` : undefined;
      return json({ data: page, ...(next ? { paging: { next } } : {}) });
    }
    throw new Error(`unexpected ${url}`);
  };
}

/** The demo rules, re-keyed to the live entity ids, as the agency's rules. */
export async function installDemoRules(db: Db): Promise<void> {
  await db.query(`DELETE FROM watch_rules WHERE agency_id = $1`, [MAIN_AGENCY_ID]);
  for (const r of RULES) {
    const params = { ...r.params } as Record<string, unknown>;
    for (const key of ['entity_caps_cents', 'entity_limits_cents']) {
      const map = params[key] as Record<string, number> | undefined;
      if (map) params[key] = Object.fromEntries(Object.entries(map).map(([id, v]) => [`meta:${id}`, v]));
    }
    const clientId = r.clientId ? liveClientId(r.clientId) : null;
    await db.query(
      `INSERT INTO watch_rules (id, agency_id, client_id, rule_type, params, severity, active) VALUES ($1, $2, $3, $4, $5::jsonb, $6, TRUE)`,
      [`live-${r.id}`, MAIN_AGENCY_ID, clientId, r.ruleType as RuleType, JSON.stringify(params), r.severity],
    );
  }
}

/** A real agency with the 5 demo clients connected through Meta, watched, with budgets. */
export async function setupLiveAgency(db: Db, opts: { currency?: string } = {}): Promise<Vault> {
  const problem = await saveMainAgency(db, { name: 'Harbor Live', timezone: 'UTC', currency: opts.currency ?? 'USD', checkTime: '07:00' });
  if (problem) throw new Error(problem);
  const vault = createVault(db, SECRET, () => T0);
  await vault.set('meta_ads.token', META_TOKEN);
  await recordTest(db, 'meta_ads', { ok: true, summary: 'Found 5 ad accounts.' }, T0);
  await updateDetails(db, 'meta_ads', { accounts: CLIENTS.map((c) => ({ id: accountOf(c.id), name: c.name })) });
  for (const c of CLIENTS) {
    const id = liveClientId(c.id);
    await upsertDiscoveredClient(db, { id, name: c.name, source: 'meta_ads', externalAccountId: accountOf(c.id), watched: true });
    await updateClientSettings(db, id, { watched: true, monthlyBudgetCents: c.monthlyBudgetCents });
  }
  await installDemoRules(db);
  return vault;
}

export const deps = (db: Db, vault: Vault, fetch: FetchLike, now = T0): WatcherDeps => ({ db, vault, fetch, now: () => now });
