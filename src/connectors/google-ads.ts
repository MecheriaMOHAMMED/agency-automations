// Google Ads without a developer token: the user pastes a generated Google Ads Script that sends
// daily ad group results to /ingest/google-ads. This module builds the script and applies what it sends.
import { timingSafeEqual } from 'node:crypto';
import { fail, type TestResult } from '../connections/types.js';
import { compareDates, isValidDate, range, subDays } from '../domain/dates.js';
import type { Db } from '../store/db.js';
import { upsertDiscoveredClient, upsertEntities, upsertRows, type LiveEntity, type LiveRow } from '../store/live.js';

export const GADS_SOURCE = 'google_ads';
export const INGEST_PATH = '/ingest/google-ads';
export const INGEST_HEADER = 'X-Ingest-Key';
/** Days the script sends each run: enough for month-to-date plus a 30-day window. */
export const SCRIPT_DAYS = 35;

export const gadsClientId = (customerId: string): string => `gads:${customerId.replace(/-/g, '')}`;
export const gadsEntityId = (adGroupId: string): string => `gads:${adGroupId}`;

/** The script the user pastes into Google Ads. Plain ES5 for the Google Ads Scripts runtime. */
export function googleAdsScript(appOrigin: string, ingestKey: string): string {
  return `// Agency automations: sends yesterday's and recent ad group results to your app once a day.
// Generated for ${appOrigin}. Read-only: it changes nothing in Google Ads.
var APP_URL = ${JSON.stringify(appOrigin + INGEST_PATH)};
var KEY = ${JSON.stringify(ingestKey)};
var DAYS = ${SCRIPT_DAYS};

function main() {
  var managed = null;
  try { managed = AdsManagerApp.accounts().get(); } catch (e) { managed = null; }
  if (managed) {
    while (managed.hasNext()) {
      var account = managed.next();
      AdsManagerApp.select(account);
      send(collect());
    }
  } else {
    send(collect());
  }
}

function day(offset, tz) {
  var d = new Date(new Date().getTime() - offset * 86400000);
  return Utilities.formatDate(d, tz, 'yyyy-MM-dd');
}

function collect() {
  var acc = AdsApp.currentAccount();
  var tz = acc.getTimeZone();
  var from = day(DAYS, tz);
  var to = day(1, tz);
  var adGroups = [];
  var groups = AdsApp.search(
    "SELECT ad_group.id, ad_group.name, ad_group.status, campaign.status FROM ad_group " +
    "WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'");
  while (groups.hasNext()) {
    var g = groups.next();
    adGroups.push({ id: String(g.adGroup.id), name: g.adGroup.name,
      active: g.adGroup.status === 'ENABLED' && g.campaign.status === 'ENABLED' });
  }
  var rows = [];
  var stats = AdsApp.search(
    "SELECT ad_group.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions " +
    "FROM ad_group WHERE segments.date BETWEEN '" + from + "' AND '" + to + "' AND ad_group.status != 'REMOVED'");
  while (stats.hasNext()) {
    var s = stats.next();
    rows.push({ adGroupId: String(s.adGroup.id), date: s.segments.date,
      costMicros: Number(s.metrics.costMicros || 0), impressions: Number(s.metrics.impressions || 0),
      clicks: Number(s.metrics.clicks || 0), conversions: Number(s.metrics.conversions || 0) });
  }
  return { customerId: acc.getCustomerId(), name: acc.getName(), currency: acc.getCurrencyCode(),
    from: from, to: to, adGroups: adGroups, rows: rows };
}

function send(account) {
  var res = UrlFetchApp.fetch(APP_URL, { method: 'post', contentType: 'application/json',
    headers: { '${INGEST_HEADER}': KEY }, payload: JSON.stringify({ accounts: [account] }), muteHttpExceptions: true });
  Logger.log(account.name + ': ' + res.getResponseCode() + ' ' + res.getContentText());
}
`;
}

export const checkIngestKey = (given: string | undefined, expected: string): boolean => {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

interface IngestAccount {
  customerId: string;
  name: string;
  currency?: string;
  from: string;
  to: string;
  adGroups: { id: string; name: string; active: boolean }[];
  rows: { adGroupId: string; date: string; costMicros: number; impressions: number; clicks: number; conversions: number }[];
}

export type IngestResult = { ok: true; accounts: number; rows: number; summary: string } | { ok: false; status: number; error: string };

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Validates the script's payload. Returns the accounts, or a short error for the script log. */
export function parseIngest(body: unknown): IngestAccount[] | string {
  const accounts = (body as { accounts?: unknown })?.accounts;
  if (!Array.isArray(accounts) || accounts.length === 0) return 'No accounts in the payload';
  for (const a of accounts as IngestAccount[]) {
    if (!isStr(a.customerId) || !isStr(a.name)) return 'Account without id or name';
    if (!isValidDate(a.from) || !isValidDate(a.to) || compareDates(a.from, a.to) > 0) return `Bad date range for ${a.name}`;
    if (!Array.isArray(a.adGroups) || !Array.isArray(a.rows)) return `Missing ad groups or rows for ${a.name}`;
    for (const g of a.adGroups) if (!isStr(g.id) || typeof g.name !== 'string') return `Bad ad group in ${a.name}`;
    for (const r of a.rows) {
      if (!isStr(r.adGroupId) || !isValidDate(r.date)) return `Bad row in ${a.name}`;
      if (![r.costMicros, r.impressions, r.clicks, r.conversions].every(isNum)) return `Bad numbers in ${a.name}`;
    }
  }
  return accounts as IngestAccount[];
}

/**
 * Stores what the script sent. New accounts become clients that aren't watched yet (the owner ticks
 * them on the Clients page). Days without results get zero rows for every listed ad group, because
 * Google Ads, like Meta, reports nothing for a day without delivery.
 */
export async function applyIngest(db: Db, accounts: IngestAccount[]): Promise<IngestResult> {
  let rowCount = 0;
  const names: string[] = [];
  for (const a of accounts) {
    const clientId = gadsClientId(a.customerId);
    await db.transaction(async (tx) => {
      await upsertDiscoveredClient(tx, { id: clientId, name: a.name, source: GADS_SOURCE, externalAccountId: a.customerId, watched: false });
      const entities: LiveEntity[] = a.adGroups.map((g) => ({
        id: gadsEntityId(g.id), externalId: g.id, name: g.name, status: g.active ? 'active' : 'paused', startedOn: null,
      }));
      await upsertEntities(tx, clientId, GADS_SOURCE, entities);
      const rows = new Map<string, LiveRow>();
      for (const r of a.rows) {
        const id = gadsEntityId(r.adGroupId);
        const key = `${id}|${r.date}`;
        const prev = rows.get(key);
        rows.set(key, {
          entityId: id, date: r.date,
          spendCents: (prev?.spendCents ?? 0) + Math.round(r.costMicros / 10_000),
          impressions: (prev?.impressions ?? 0) + Math.round(r.impressions),
          clicks: (prev?.clicks ?? 0) + Math.round(r.clicks),
          conversions: (prev?.conversions ?? 0) + Math.round(r.conversions),
        });
      }
      const listed = new Set(entities.map((e) => e.id));
      for (const e of entities) {
        for (const date of range(a.from, a.to)) {
          const key = `${e.id}|${date}`;
          if (!rows.has(key)) rows.set(key, { entityId: e.id, date, spendCents: 0, impressions: 0, clicks: 0, conversions: 0 });
        }
      }
      const known = [...rows.values()].filter((r) => listed.has(r.entityId));
      rowCount += await upsertRows(tx, clientId, GADS_SOURCE, known);
    });
    names.push(a.name);
  }
  const days = accounts[0] ? range(accounts[0].from, accounts[0].to).length : 0;
  const summary = `Received ${days} days for ${accounts.length} account${accounts.length === 1 ? '' : 's'}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? `, and ${names.length - 3} more` : ''}.`;
  return { ok: true, accounts: accounts.length, rows: rowCount, summary };
}

/** Connection status from the last ingest: nothing yet, stale (no data for yesterday), or fine. */
export function googleAdsStatus(lastSyncAt: string | null, lastDataTo: string | null, today: string, lastSummary: string | null): TestResult {
  if (!lastSyncAt || !lastDataTo) return fail('gads_no_data_yet');
  if (compareDates(lastDataTo, subDays(today, 1)) < 0) return fail('gads_stale');
  return { ok: true, summary: lastSummary ?? 'Receiving data from Google Ads.' };
}
