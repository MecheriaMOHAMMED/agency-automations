// Phase 9 gate 5 and the Google Ads / CSV sources: ingest key checks, idempotent upserts, zero rows,
// a real check on Google fixtures, and CSV parsing, mapping and import.
import { Script } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getConnection } from '../src/connections/store.js';
import { guessMapping, importCsv, parseCsv, parseNumber, type CsvMapping } from '../src/connectors/csv.js';
import { googleAdsScript, googleAdsStatus, INGEST_HEADER } from '../src/connectors/google-ads.js';
import { renderText } from '../src/digest/text.js';
import { DID_NOT_RUN } from '../src/digest/model.js';
import { saveMainAgency } from '../src/web/agency.js';
import { ADSETS } from '../src/seed/fixtures.js';
import { generateMetrics } from '../src/seed/generate.js';
import { updateClientSettings } from '../src/store/live.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { createApp } from '../src/web/app.js';
import { createVault } from '../src/web/vault.js';
import { runWatcher } from '../src/watcher/run.js';
import { closeStore, emptyStore } from './runner-helpers.js';
import { SECRET, T0, deps, setupLiveAgency } from './live-helpers.js';

const KEY = 'ingest-key-for-tests-0123456789';
const CUSTOMER = '123-456-7890';

/** What the Google Ads Script would send for Peak Gyms (no rows for days without delivery). */
function peakGymsPayload(overrides: Partial<{ to: string }> = {}) {
  const groups = ADSETS.filter((a) => a.clientId === 'peak-gyms');
  const from = '2026-10-12';
  const to = overrides.to ?? '2026-11-15';
  const rows = generateMetrics()
    .filter((r) => groups.some((g) => g.id === r.adsetId) && r.date >= from && r.date <= to && (r.spendCents > 0 || r.impressions > 0))
    .map((r) => ({ adGroupId: r.adsetId, date: r.date, costMicros: r.spendCents * 10_000, impressions: r.impressions, clicks: r.clicks, conversions: r.conversions }));
  return {
    accounts: [{
      customerId: CUSTOMER, name: 'Peak Gyms', currency: 'USD', from, to,
      adGroups: groups.map((g) => ({ id: g.id, name: g.name, active: g.status === 'active' })), rows,
    }],
  };
}

let store: PostgresStore;
beforeEach(async () => {
  store = await emptyStore();
});
afterEach(() => closeStore(store));

const app = () => createApp({ db: store.db, bootProblem: null, now: () => T0, appSecret: SECRET, fetch: async () => { throw new Error('no network in this test'); } });
const ingest = (body: unknown, key?: string) =>
  app().request('/ingest/google-ads', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { [INGEST_HEADER]: key } : {}) },
    body: JSON.stringify(body),
  });
const metricsDump = async () => JSON.stringify(await store.db.query(`SELECT * FROM metrics_daily ORDER BY entity_id, date`));

describe('Google Ads ingest', () => {
  beforeEach(async () => {
    await createVault(store.db, SECRET, () => T0).set('google_ads.ingest_key', KEY);
    await saveMainAgency(store.db, { name: 'Harbor Live', timezone: 'UTC', currency: 'USD', checkTime: '07:00' });
  });

  it('before the agency is set up, a correct POST gets a clear 409, not a crash', async () => {
    await store.db.query(`DELETE FROM agency`);
    const res = await ingest(peakGymsPayload(), KEY);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: 'Finish setting up the app first, then run the script again.' });
  });

  it('rejects a missing or wrong key, and marks the connection', async () => {
    expect((await ingest(peakGymsPayload())).status).toBe(401);
    const wrong = await ingest(peakGymsPayload(), 'wrong-key');
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ ok: false, error: 'gads_bad_secret' });
    expect((await getConnection(store.db, 'google_ads_script'))?.lastErrorCode).toBe('gads_bad_secret');
    expect(await store.listClients()).toEqual([]);
  });

  it('rejects a malformed payload with a short reason', async () => {
    const res = await ingest({ accounts: [{ customerId: 'x', name: 'X', from: '2026-11-15', to: '2026-11-01', adGroups: [], rows: [] }] }, KEY);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: 'Bad date range for X' });
  });

  it('stores ad groups and daily rows, fills days without delivery, and repeating the POST changes nothing', async () => {
    const res = await ingest(peakGymsPayload(), KEY);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, accounts: 1, rows: 3 * 35 });
    const client = (await store.db.query<{ id: string; watched: boolean; name: string }>(`SELECT id, watched, name FROM clients`))[0]!;
    expect(client).toEqual({ id: 'gads:1234567890', watched: false, name: 'Peak Gyms' });
    const pg1 = await store.getMetrics('gads:pg-1', '2026-11-13', '2026-11-15');
    expect(pg1.map((r) => r.spendCents)).toEqual([0, 0, 0]);
    expect((await getConnection(store.db, 'google_ads_script'))).toMatchObject({
      status: 'ok', summary: 'Received 35 days for 1 account: Peak Gyms.', details: { lastDataTo: '2026-11-15' },
    });

    const before = await metricsDump();
    expect((await ingest(peakGymsPayload(), KEY)).status).toBe(200);
    expect(await metricsDump()).toBe(before);
  });

  it('a watched Google Ads client is checked like any other: Jan Offer – LAL has no delivery', async () => {
    await setupLiveAgency(store.db);
    await store.db.query(`UPDATE clients SET watched = FALSE`); // only the Google client below
    await ingest(peakGymsPayload(), KEY);
    await updateClientSettings(store.db, 'gads:1234567890', { watched: true, monthlyBudgetCents: 600000 });
    const vault = createVault(store.db, SECRET, () => T0);
    const out = await runWatcher(deps(store.db, vault, async () => { throw new Error('no Meta calls expected'); }), { checkDate: '2026-11-16' });
    const text = renderText(out.digest);
    expect(text).toContain('Morning check · 1 account · 1 alert across 1 account');
    expect(text).toContain('No delivery · Jan Offer – LAL');
    expect(text).toContain('Active, no spend for 3 days');
  });

  it("a watched Google Ads client without yesterday's data is reported, never clear", async () => {
    await setupLiveAgency(store.db);
    await store.db.query(`UPDATE clients SET watched = FALSE`);
    await ingest(peakGymsPayload({ to: '2026-11-14' }), KEY);
    await updateClientSettings(store.db, 'gads:1234567890', { watched: true, monthlyBudgetCents: 0 });
    const out = await runWatcher(deps(store.db, createVault(store.db, SECRET, () => T0), async () => { throw new Error('no'); }), { checkDate: '2026-11-16' });
    // The only watched client failed, so the digest says the check did not run, and nothing else.
    expect(renderText(out.digest)).toBe(`${DID_NOT_RUN}
`);
    const events = await store.listRunEvents(out.result.run.id);
    expect(events.map((e) => e.detail)).toContainEqual(expect.stringContaining('No data for 2026-11-15'));
  });

  it('status: nothing yet, stale, fine', () => {
    expect(googleAdsStatus(null, null, '2026-11-16', null)).toMatchObject({ ok: false, code: 'gads_no_data_yet' });
    expect(googleAdsStatus('2026-11-15T05:00:00Z', '2026-11-14', '2026-11-16', null)).toMatchObject({ ok: false, code: 'gads_stale' });
    expect(googleAdsStatus('2026-11-16T05:00:00Z', '2026-11-15', '2026-11-16', 'Received 35 days for 1 account: Peak Gyms.'))
      .toEqual({ ok: true, summary: 'Received 35 days for 1 account: Peak Gyms.' });
  });

  it('the generated script is valid JavaScript with this app’s URL and key in it', () => {
    const script = googleAdsScript('https://watch.up.railway.app', KEY);
    expect(() => new Script(script)).not.toThrow();
    expect(script).toContain('"https://watch.up.railway.app/ingest/google-ads"');
    expect(script).toContain(`"${KEY}"`);
    expect(script).toContain("'X-Ingest-Key': KEY");
  });

  it('the setup page shows the script and a status, and creates the key once', async () => {
    const vault = createVault(store.db, SECRET, () => T0);
    await vault.delete('google_ads.ingest_key');
    const owner = await app().request('/setup/owner', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: 'Maya', email: 'maya@agency.test', password: 'long enough password' }).toString(),
    });
    const cookie = `sid=${/sid=([^;]+)/.exec(owner.headers.get('set-cookie')!)![1]}`;
    await app().request('/setup/agency', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
      body: new URLSearchParams({ name: 'H', timezone: 'UTC', currency: 'USD', checkTime: '07:00' }).toString(),
    });
    const page = await (await app().request('/setup/google-ads', { headers: { cookie } })).text();
    expect(page).toContain('Copy script');
    expect(page).toContain('Nothing has arrived from Google Ads yet.');
    const key = await vault.get('google_ads.ingest_key');
    expect(key).toBeTruthy();
    expect(page).toContain(key!);
    await app().request('/setup/google-ads', { headers: { cookie } });
    expect(await vault.get('google_ads.ingest_key')).toBe(key);
  });
});

describe('CSV', () => {
  const CSV = [
    'Date,Account name,Ad set name,Amount spent (USD),Impressions,Link clicks,Results',
    '2026-11-14,"Acme, Inc.",Prospecting,"1,234.50",10000,120,9',
    '2026-11-15,"Acme, Inc.",Prospecting,$99.00,8000,80,2',
    '2026-11-15,Beta Co,"Retargeting ""warm""",12,500,9,1',
  ].join('\n');
  const mapping: CsvMapping = {
    date: 'Date', account: 'Account name', adset: 'Ad set name', spend: 'Amount spent (USD)',
    impressions: 'Impressions', clicks: 'Link clicks', conversions: 'Results',
  };

  it('parses quotes, doubled quotes, commas in fields, and semicolon files', () => {
    const rows = parseCsv(CSV);
    expect(rows[1]).toEqual(['2026-11-14', 'Acme, Inc.', 'Prospecting', '1,234.50', '10000', '120', '9']);
    expect(rows[3]![2]).toBe('Retargeting "warm"');
    expect(parseCsv('a;b\r\n1;2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('guesses common column names and reads money', () => {
    expect(guessMapping(parseCsv(CSV)[0]!)).toEqual(mapping);
    expect(parseNumber('1,234.50')).toBe(1234.5);
    expect(parseNumber('$99.00')).toBe(99);
    expect(parseNumber('twelve')).toBeNull();
  });

  it('imports into clients, ad sets and daily rows; importing again changes nothing', async () => {
    await setupLiveAgency(store.db);
    const r = await importCsv(store.db, CSV, mapping);
    expect(r).toMatchObject({ ok: true, clients: 2, rows: 3, summary: 'Imported 3 rows for 2 clients.' });
    const rows = await store.getMetrics('csv:acme-inc:prospecting', '2026-11-01', '2026-11-30');
    expect(rows.map((x) => x.spendCents)).toEqual([123450, 9900]);
    const before = await metricsDump();
    await importCsv(store.db, CSV, mapping);
    expect(await metricsDump()).toBe(before);
  });

  it('reports the exact row and value for a bad date or number, a missing column, and an empty file; nothing is written', async () => {
    await setupLiveAgency(store.db);
    expect(await importCsv(store.db, CSV.replace('2026-11-15,Beta', '15/11/2026,Beta'), mapping))
      .toMatchObject({ ok: false, code: 'csv_bad_date', message: 'Row 4 has a date the app can’t read: "15/11/2026".' });
    expect(await importCsv(store.db, CSV.replace('10000', 'n/a'), mapping))
      .toMatchObject({ ok: false, code: 'csv_bad_number', message: 'Row 2 has "n/a" where a number belongs.' });
    expect(await importCsv(store.db, CSV, { ...mapping, clicks: '' })).toMatchObject({ ok: false, code: 'csv_missing_column', message: 'The file has no column for Clicks.' });
    expect(await importCsv(store.db, 'Date,Spend\n', mapping)).toMatchObject({ ok: false, code: 'csv_empty' });
    expect((await store.db.query(`SELECT 1 FROM metrics_daily WHERE source = 'csv'`)).length).toBe(0);
  });
});
