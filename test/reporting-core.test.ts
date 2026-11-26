// Phase 10 gate (pure parts): spec 01 test 1 (arithmetic), 2 (seeded events in the facts),
// 3 (zero baseline), 4 (validation catches a wrong number); periods; adapter error mapping.
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { accessToken, ga4Sessions, mapGa4Error, parseServiceAccount, signJwt } from '../src/connectors/ga4.js';
import { mapAiError, providerMessage, testAi } from '../src/outputs/ai.js';
import { mapSmtpError, testSmtp, type MailTransport } from '../src/outputs/email.js';
import { kpiLine, numbersOnlyDraft, periodLabel } from '../src/reporting/draft.js';
import { buildFacts, previousPeriod, type FactRow, type Facts } from '../src/reporting/facts.js';
import { isoWeekday, isReportDue, periodsFor, DEFAULT_CONFIG } from '../src/reporting/run.js';
import { extractNumbers, validateSummary } from '../src/reporting/validate.js';
import { ADSETS, CLIENTS } from '../src/seed/fixtures.js';
import { generateMetrics } from '../src/seed/generate.js';

const ROWS = generateMetrics();
const PERIOD = { start: '2026-11-09', end: '2026-11-15' };
const PREVIOUS = { start: '2026-11-02', end: '2026-11-08' };

function rowsFor(clientId: string): FactRow[] {
  const ids = new Set(ADSETS.filter((a) => a.clientId === clientId).map((a) => a.id));
  return ROWS.filter((r) => ids.has(r.adsetId)).map((r) => ({
    source: 'meta_ads', entityId: r.adsetId, entityName: ADSETS.find((a) => a.id === r.adsetId)!.name,
    date: r.date, spendCents: r.spendCents, impressions: r.impressions, clicks: r.clicks, conversions: r.conversions,
  }));
}

function factsFor(clientId: string, extra: Partial<Parameters<typeof buildFacts>[0]> = {}): Facts {
  return buildFacts({
    client: CLIENTS.find((c) => c.id === clientId)!.name, currency: 'USD', period: PERIOD, previous: PREVIOUS,
    rows: rowsFor(clientId), kpis: ['conversions', 'cpa', 'spend'], expectedSources: ['meta_ads'], ...extra,
  });
}

/** Totals summed by hand from the raw generated rows, independent of buildFacts. */
function byHand(clientId: string, from: string, to: string) {
  const ids = new Set(ADSETS.filter((a) => a.clientId === clientId).map((a) => a.id));
  const rows = ROWS.filter((r) => ids.has(r.adsetId) && r.date >= from && r.date <= to);
  const spend = rows.reduce((a, r) => a + r.spendCents, 0);
  const conv = rows.reduce((a, r) => a + r.conversions, 0);
  const imp = rows.reduce((a, r) => a + r.impressions, 0);
  const clicks = rows.reduce((a, r) => a + r.clicks, 0);
  return { spend: spend / 100, conv, cpa: conv ? spend / 100 / conv : null, ctr: imp ? (clicks / imp) * 100 : null };
}

const r2 = (x: number) => Math.round(x * 100) / 100;

describe('spec 01 test 1: arithmetic matches hand calculation for every demo client', () => {
  for (const c of CLIENTS) {
    it(c.name, () => {
      const f = factsFor(c.id);
      const cur = byHand(c.id, PERIOD.start, PERIOD.end);
      const prev = byHand(c.id, PREVIOUS.start, PREVIOUS.end);
      expect(f.totals.spend.current).toBe(r2(cur.spend));
      expect(f.totals.spend.previous).toBe(r2(prev.spend));
      expect(f.totals.conversions).toMatchObject({ current: cur.conv, previous: prev.conv });
      expect(f.totals.cpa.current).toBe(cur.cpa === null ? null : r2(cur.cpa));
      expect(f.totals.ctr.current).toBe(cur.ctr === null ? null : r2(cur.ctr));
      const pct = Math.round(((r2(cur.spend) - r2(prev.spend)) / r2(prev.spend)) * 1000) / 10;
      expect(f.totals.spend.change_pct).toBe(pct);
    });
  }
});

describe('spec 01 test 2: the seeded events show up in the right client’s facts', () => {
  it('Bright Dental: Implants – Broad conversions fall (E1) and CPA worsens', () => {
    const f = factsFor('bright-dental');
    expect(f.top_movers[0]).toMatchObject({ entity: 'Implants – Broad', current: 9, previous: 14, change_pct: -35.7 });
    expect(f.flags).toContain('cpa_worsened');
  });
  it('Northwind: spend and conversions up about 40% (E4)', () => {
    const f = factsFor('northwind');
    expect(f.totals.spend.change_pct!).toBeGreaterThan(35);
    expect(f.flags).toEqual(expect.arrayContaining(['spend_up', 'conversions_up']));
  });
  it('Peak Gyms: Jan Offer – LAL conversions drop after delivery stopped (E2)', () => {
    expect(factsFor('peak-gyms').top_movers.map((m) => m.entity)).toContain('Jan Offer – LAL');
  });
  it('Ledger & Co: no mover from a tiny ad set (volume guard)', () => {
    expect(factsFor('ledger').top_movers.map((m) => m.entity)).not.toContain('Podcast Sponsorship Test');
  });
});

describe('spec 01 test 3: zero baseline gives no percentages', () => {
  it('a client with nothing in the previous period: change is null and the draft says "new this period"', () => {
    const lc2 = rowsFor('ledger').filter((r) => r.entityId === 'lc-2');
    const f = buildFacts({ client: 'Podcast test', currency: 'USD', period: PERIOD, previous: PREVIOUS, rows: lc2, kpis: ['spend'], expectedSources: ['meta_ads'] });
    expect(f.totals.spend).toEqual({ current: 42, previous: 0, change_pct: null });
    expect(f.flags).toContain('no_previous_data');
    const draft = numbersOnlyDraft(f);
    expect(draft).toContain('new this period');
    expect(draft).not.toMatch(/[+−]\d+(\.\d)?%/); // no percentage changes
    expect(draft).not.toContain('on the previous period');
    expect(validateSummary(draft, f).ok).toBe(true);
  });
  it('a silent source is listed, not hidden', () => {
    const f = factsFor('bright-dental', { expectedSources: ['meta_ads', 'google_ads'] });
    expect(f.missing_sources).toEqual(['google_ads']);
    expect(numbersOnlyDraft(f)).toContain('No data this period from: Google Ads.');
  });
});

describe('spec 01 test 4: the number check', () => {
  const f = factsFor('northwind');
  const spend = f.totals.spend.current!;
  const conv = f.totals.conversions.current!;
  const pct = f.totals.spend.change_pct!;

  it('accepts a text where every figure comes from the facts, with normal rounding, dates and the period length', () => {
    const text = `What changed\nOver the 7 days of Nov 9–15 spend was $${spend.toLocaleString('en-US')}, up ${pct}% (about ${Math.round(pct)}%). Conversions reached ${conv}.`;
    expect(validateSummary(text, f)).toEqual({ ok: true, unverified: [] });
  });

  it('catches an injected wrong number, and a percentage rounded the wrong way', () => {
    const v = validateSummary(`Spend was $${spend}, conversions ${conv + 7}.`, f);
    expect(v.ok).toBe(false);
    expect(v.unverified).toEqual([String(conv + 7)]);
    expect(validateSummary(`Spend rose ${Math.round(pct) + 1}%.`, f).ok).toBe(false);
  });

  it('checks the unit: a money figure must be money and a percentage must be a percentage', () => {
    // A conversions count or a change percentage written as dollars is wrong, even if the digits match.
    expect(validateSummary(`CPA came in at $${conv}.`, f)).toEqual({ ok: false, unverified: [`$${conv}`] });
    expect(validateSummary(`CPA came in at $${Math.trunc(Math.abs(pct))}.`, f).ok).toBe(false);
    expect(validateSummary(`Conversions up ${conv}%.`, f).ok).toBe(false);
    // A bare number may be either.
    expect(validateSummary(`Spend rose ${Math.round(pct)} percent to ${Math.round(spend)}.`, f).ok).toBe(true);
  });

  it('ignores numbers that are part of names', () => {
    expect(validateSummary('Retargeting – 14d and Q2 Promo and ad set nw-3 did well.', f).ok).toBe(true);
    const named = { ...f, top_movers: [{ entity: 'Lookalike 1%', source: 'meta_ads', metric: 'conversions' as const, current: 10, previous: 20, change_pct: -50 }] };
    expect(validateSummary('Lookalike 1% did well.', named).ok).toBe(true);
  });

  it('reads money, thousands separators, signs and percentages', () => {
    expect(extractNumbers('Spend $4,210.50 (−21.8%) and 96 conversions').map((n) => [n.value, n.decimals]))
      .toEqual([[4210.5, 2], [21.8, 1], [96, 0]]);
  });

  it('the numbers-only draft and the KPI line always pass', () => {
    for (const c of CLIENTS) {
      const facts = factsFor(c.id);
      expect(validateSummary(numbersOnlyDraft(facts), facts).ok, c.id).toBe(true);
      expect(validateSummary(kpiLine(facts), facts).ok, c.id).toBe(true);
    }
  });
});

describe('periods and schedule', () => {
  it('weekly covers the 7 days before the send date; monthly the previous calendar month', () => {
    expect(periodsFor('weekly', '2026-11-16')).toEqual({ period: PERIOD, previous: PREVIOUS });
    expect(periodsFor('monthly', '2026-12-01')).toEqual({
      period: { start: '2026-11-01', end: '2026-11-30' }, previous: { start: '2026-10-01', end: '2026-10-31' },
    });
    expect(previousPeriod({ start: '2026-03-01', end: '2026-03-07' })).toEqual({ start: '2026-02-22', end: '2026-02-28' });
  });
  it('knows weekdays and when a report is due', () => {
    expect(isoWeekday('2024-01-01')).toBe(1);
    expect(isoWeekday('2024-01-07')).toBe(7);
    const c = { ...DEFAULT_CONFIG('x'), active: true, sendDay: isoWeekday('2026-11-16'), sendTime: '08:00' };
    expect(isReportDue(c, { date: '2026-11-16', time: '07:59' })).toBe(false);
    expect(isReportDue(c, { date: '2026-11-16', time: '08:00' })).toBe(true);
    expect(isReportDue(c, { date: '2026-11-17', time: '09:00' })).toBe(false);
    expect(isReportDue({ ...c, active: false }, { date: '2026-11-16', time: '09:00' })).toBe(false);
    expect(isReportDue({ ...c, cadence: 'monthly' }, { date: '2026-12-01', time: '08:00' })).toBe(true);
  });
  it('labels periods', () => {
    expect(periodLabel('2026-11-09', '2026-11-15')).toBe('Nov 9–15');
    expect(periodLabel('2026-10-27', '2026-11-02')).toBe('Oct 27 – Nov 2');
    expect(periodLabel('2026-11-01', '2026-11-30')).toBe('November 2026');
  });
});

describe('AI provider', () => {
  const cfg = { provider: 'groq', baseUrl: 'https://api.groq.test/openai/v1', model: 'm', apiKey: 'k' };
  const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
  it('maps auth, model and quota errors', () => {
    expect(mapAiError(401, {})).toMatchObject({ code: 'ai_invalid_key' });
    expect(mapAiError(404, { error: { code: 'model_not_found' } })).toMatchObject({ code: 'ai_model_missing' });
    expect(mapAiError(429, { error: { message: 'You exceeded your current quota' } })).toMatchObject({ code: 'ai_quota' });
    expect(mapAiError(500, {})).toBeNull();
  });
  it('masks anything that looks like a key in the provider message', () => {
    expect(providerMessage({ error: { message: 'Incorrect API key provided: sk-proj-abcdef123456.' } })).toBe('Incorrect API key provided: [key].');
    expect(providerMessage({})).toBeNull();
  });
  it('when the model is rejected and the model list cannot be read, says so without a list', async () => {
    const f = async (url: string) => (url.endsWith('/models')
      ? new Response('nope', { status: 500 })
      : new Response(JSON.stringify({ error: { message: 'model gone', code: 'model_not_found' } }), { status: 404 }));
    const r = await testAi(cfg, f);
    expect(r).toMatchObject({ ok: false, code: 'ai_model_missing', providerSaid: 'model gone' });
    expect(r.ok ? null : r.options).toBeUndefined();
  });
  it('tests with a one-line request', async () => {
    expect(await testAi(cfg, reply(200, { choices: [{ message: { content: 'OK' } }] }))).toMatchObject({ ok: true, summary: 'Connected to Groq (free tier), model m.' });
    expect(await testAi(cfg, reply(401, { error: { message: 'Invalid API Key' } }))).toMatchObject({ ok: false, code: 'ai_invalid_key' });
  });
});

describe('email (SMTP)', () => {
  const cfg = { host: 'smtp.test', port: 465, user: 'reports@agency.test', password: 'p', fromName: 'Harbor' };
  const transport = (over: Partial<MailTransport> = {}): MailTransport => ({ verify: async () => true, sendMail: async () => ({}), ...over });
  it('maps login, two-step and connection errors', () => {
    expect(mapSmtpError({ code: 'EAUTH', responseCode: 535 })).toMatchObject({ code: 'smtp_auth_failed' });
    expect(mapSmtpError({ code: 'EAUTH', responseCode: 534, response: '534-5.7.9 Application-specific password required' })).toMatchObject({ code: 'smtp_2fa_off' });
    expect(mapSmtpError({ code: 'ECONNECTION' })).toMatchObject({ code: 'smtp_unreachable' });
  });
  it('a test logs in and sends to the account itself', async () => {
    const sent: unknown[] = [];
    expect(await testSmtp(cfg, () => transport({ sendMail: async (m) => sent.push(m) }))).toEqual({ ok: true, summary: 'Sent a test email to reports@agency.test.' });
    expect(sent).toMatchObject([{ to: 'reports@agency.test', from: '"Harbor" <reports@agency.test>' }]);
    expect(await testSmtp(cfg, () => transport({ verify: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 }); } })))
      .toMatchObject({ ok: false, code: 'smtp_auth_failed' });
  });
});

describe('GA4', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const keyFile = JSON.stringify({ type: 'service_account', client_email: 'agency@proj.iam.gserviceaccount.com', private_key: privateKey, project_id: 'proj' });
  const sa = parseServiceAccount(keyFile) as Exclude<ReturnType<typeof parseServiceAccount>, { ok: boolean }>;

  it('reads a key file and rejects anything else', () => {
    expect(sa.client_email).toBe('agency@proj.iam.gserviceaccount.com');
    expect(parseServiceAccount('{"type":"authorized_user"}')).toMatchObject({ ok: false, code: 'google_bad_key_file' });
    expect(parseServiceAccount('not json')).toMatchObject({ ok: false, code: 'google_bad_key_file' });
    expect(signJwt(sa, 'scope', 1_800_000_000).split('.')).toHaveLength(3);
  });

  it('gets a token, reads daily sessions, and maps disabled API and missing access', async () => {
    const fetch = async (url: string) => {
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't' }));
      if (url.includes('/properties/111:')) return new Response(JSON.stringify({ rows: [{ dimensionValues: [{ value: '20261115' }], metricValues: [{ value: '1284' }] }] }));
      if (url.includes('/properties/222:')) return new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Google Analytics Data API has not been used in project', details: [{ reason: 'SERVICE_DISABLED' }] } }), { status: 403 });
      return new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'User does not have sufficient permissions' } }), { status: 403 });
    };
    expect(await accessToken(sa, 's', 1_800_000_000, fetch)).toBe('t');
    expect(await ga4Sessions(sa, '111', '2026-11-15', '2026-11-15', 1_800_000_000, fetch)).toEqual([{ date: '2026-11-15', sessions: 1284 }]);
    expect(await ga4Sessions(sa, '222', '2026-11-15', '2026-11-15', 1_800_000_000, fetch)).toMatchObject({ code: 'google_api_disabled', message: 'The Google Analytics Data API is turned off in your Google Cloud project.' });
    expect(await ga4Sessions(sa, '333', '2026-11-15', '2026-11-15', 1_800_000_000, fetch)).toMatchObject({ code: 'ga4_no_access' });
    expect(await ga4Sessions(sa, 'not-a-number', '2026-11-15', '2026-11-15', 1_800_000_000, fetch)).toMatchObject({ code: 'ga4_no_access' });
    expect(mapGa4Error(500, {}, '1')).toBeNull();
  });

  it('sessions add sessions and conversion rate to the facts', () => {
    const f = factsFor('northwind', { sessions: [{ date: '2026-11-10', sessions: 1000 }, { date: '2026-11-03', sessions: 800 }] });
    expect(f.totals.sessions).toEqual({ current: 1000, previous: 800, change_pct: 25 });
    expect(f.totals.conversion_rate!.current).toBe(r2((f.totals.conversions.current! / 1000) * 100));
  });
});
