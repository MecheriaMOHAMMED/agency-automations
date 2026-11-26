// Phase 10 gate: spec 01 tests 5 (idempotency) and 6 (approval paths, timeout), the AI paths
// (verified, regenerated, needs review, numbers only), and gate 2: a report with an unverified figure
// can't be sent from the app, from Slack, or by the scheduler.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../src/connections/types.js';
import type { MailTransport } from '../src/outputs/email.js';
import type { Facts } from '../src/reporting/facts.js';
import {
  approveAndSend, editReport, generateReport, getReport, isoWeekday, KEYS, periodsFor, processReminders, retryFailed,
  runDueReports, saveReportConfig, skipReport, DEFAULT_CONFIG,
} from '../src/reporting/run.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { createApp } from '../src/web/app.js';
import { resetLoginLimits } from '../src/web/auth.js';
import type { Vault } from '../src/web/vault.js';
import { syncMeta } from '../src/watcher/run.js';
import { closeStore, emptyStore } from './runner-helpers.js';
import { SECRET, T0, deps, liveClientId, metaFetch, metaFixture, setupLiveAgency } from './live-helpers.js';

const CLIENT = liveClientId('bright-dental');
const { period, previous } = periodsFor('weekly', '2026-11-16');
const SIGNING = '0123456789abcdef0123456789abcdef';

interface Harness {
  store: PostgresStore;
  vault: Vault;
  mails: { to: string; subject: string; text: string }[];
  slack: { text: string; blocks?: { type: string; elements?: { action_id?: string }[]; text?: { text: string } }[] }[];
  ai: (string | number | Error)[];
  mailFails: boolean;
  fetch: FetchLike;
  mail: () => MailTransport;
  now: Date;
}

let h: Harness;

/** A good AI answer built from the facts it was sent, so every figure is real. */
function goodText(facts: Facts): string {
  return `What changed\nSpend was $${facts.totals.spend.current} and conversions were ${facts.totals.conversions.current} for Nov 9–15.\n\nWhat happens next\nWe will keep watching.`;
}

beforeEach(async () => {
  resetLoginLimits();
  const store = await emptyStore();
  const vault = await setupLiveAgency(store.db);
  await syncMeta(deps(store.db, vault, metaFetch(metaFixture())), '2026-11-16');
  await vault.set(KEYS.smtpConfig, JSON.stringify({ host: 'smtp.test', port: 465, user: 'reports@harbor.test', fromName: 'Harbor' }));
  await vault.set(KEYS.smtpPassword, 'app-password');
  await saveReportConfig(store.db, { ...DEFAULT_CONFIG(CLIENT), recipients: ['dr.lee@brightdental.test'], active: true, sendDay: isoWeekday('2026-11-16'), sendTime: '07:00' });
  h = {
    store, vault, mails: [], slack: [], ai: [], mailFails: false, now: T0,
    fetch: async (url, init) => {
      if (url.includes('/chat/completions')) {
        const next = h.ai.shift() ?? 'good';
        if (next instanceof Error) throw next;
        if (typeof next === 'number') return new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: next });
        const content = JSON.parse(String(init!.body)).messages[1].content as string;
        if (!content.startsWith('Facts:')) return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
        const facts = JSON.parse(content.replace(/^Facts:\n/, '')) as Facts;
        const text = next === 'good' ? goodText(facts) : next === 'bad' ? `${goodText(facts)} Leads grew by 9999.` : next;
        return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }));
      }
      if (url.includes('slack.com/api/chat.postMessage')) {
        h.slack.push(JSON.parse(String(init!.body)));
        return new Response(JSON.stringify({ ok: true }));
      }
      throw new Error(`unexpected ${url}`);
    },
    mail: () => ({
      verify: async () => true,
      sendMail: async (m) => {
        if (h.mailFails) throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 });
        h.mails.push({ to: m.to, subject: m.subject, text: m.text });
        return {};
      },
    }),
  };
});
afterEach(() => closeStore(h.store));

const rdeps = () => ({ db: h.store.db, vault: h.vault, fetch: h.fetch, now: () => h.now, mail: h.mail });
const withAi = async () => {
  await h.vault.set(KEYS.aiConfig, JSON.stringify({ provider: 'groq', baseUrl: 'https://api.groq.test/openai/v1', model: 'm' }));
  await h.vault.set(KEYS.aiKey, 'key');
};
const withSlack = async () => {
  await h.vault.set('slack.bot_token', 'xoxb-1-2-fixture');
  await h.vault.set('slack.signing_secret', SIGNING);
  await h.store.db.query(`INSERT INTO connections (id, kind, status, details) VALUES ('slack', 'slack', 'ok', $1::jsonb)`, [JSON.stringify({ channelId: 'C1', channelName: 'reports' })]);
};
const draft = async () => (await generateReport(rdeps(), CLIENT, period, previous)).report;
const actionIds = (i: number) => (h.slack[i]!.blocks ?? []).filter((b) => b.type === 'actions').flatMap((b) => (b.elements ?? []).map((e) => e.action_id ?? ''));

describe('drafting', () => {
  it('AI text with only real figures is drafted and offered for approval in Slack', async () => {
    await withAi();
    await withSlack();
    const r = await draft();
    expect(r).toMatchObject({ status: 'drafted', numbersOnly: false, flaggedFigures: [], periodStart: '2026-11-09', periodEnd: '2026-11-15' });
    expect(r.draftText).toContain('What changed');
    expect(actionIds(0)).toEqual([`rapprove:${r.id}`, `rskip:${r.id}`]);
  });

  it('a wrong figure is regenerated once; when it stays wrong the draft needs review and Slack offers no Approve', async () => {
    await withAi();
    await withSlack();
    h.ai = ['bad', 'bad'];
    const r = await draft();
    expect(r).toMatchObject({ status: 'needs_review', flaggedFigures: ['9999'], note: 'Needs review: unverified figure.' });
    expect(actionIds(0)).toEqual([`rskip:${r.id}`]);
    expect(JSON.stringify(h.slack[0])).toContain('Needs review: unverified figure');
  });

  it('a wrong figure followed by a clean regeneration is drafted', async () => {
    await withAi();
    h.ai = ['bad', 'good'];
    expect((await draft()).status).toBe('drafted');
  });

  it('without AI, or when the provider refuses or can’t be reached, the draft is numbers only', async () => {
    expect(await draft()).toMatchObject({ status: 'drafted', numbersOnly: true, note: 'Numbers only: no AI provider is connected.' });
    await h.store.db.query(`DELETE FROM reports`);
    await withAi();
    h.ai = [401];
    expect(await draft()).toMatchObject({ numbersOnly: true, note: "Numbers only: The AI provider didn't accept this key." });
    await h.store.db.query(`DELETE FROM reports`);
    h.ai = [new Error('ECONNRESET'), new Error('ECONNRESET'), new Error('ECONNRESET')];
    expect(await draft()).toMatchObject({ numbersOnly: true, note: 'Numbers only: the AI provider could not be reached.' });
  });
});

describe('spec 01 test 5: idempotency', () => {
  it('the same period twice gives one report and one Slack message', async () => {
    await withSlack();
    const first = await generateReport(rdeps(), CLIENT, period, previous);
    const second = await generateReport(rdeps(), CLIENT, period, previous);
    expect(first.created).toBe(true);
    expect(second).toMatchObject({ created: false, report: { id: first.report.id } });
    expect(h.slack).toHaveLength(1);
    expect((await h.store.db.query(`SELECT 1 FROM reports`)).length).toBe(1);
  });

  it('the schedule creates the report once when due', async () => {
    h.now = new Date('2026-11-16T06:59:00Z');
    expect(await runDueReports(rdeps())).toBe(0);
    h.now = new Date('2026-11-16T07:00:00Z');
    expect(await runDueReports(rdeps())).toBe(1);
    h.now = new Date('2026-11-16T09:00:00Z');
    expect(await runDueReports(rdeps())).toBe(0);
  });
});

describe('spec 01 test 6: approval paths', () => {
  it('Approve sends the email to the client and records who approved', async () => {
    const r = await draft();
    const out = await approveAndSend(rdeps(), r.id, 'user:maya@agency.test');
    expect(out).toMatchObject({ ok: true, message: 'Sent to dr.lee@brightdental.test.' });
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0]).toMatchObject({ to: 'dr.lee@brightdental.test', subject: 'Bright Dental Group · Nov 9–15 report' });
    expect(await getReport(h.store.db, r.id)).toMatchObject({ status: 'sent', approvedBy: 'user:maya@agency.test' });
    expect((await approveAndSend(rdeps(), r.id, 'x')).ok).toBe(false); // never twice
    expect(h.mails).toHaveLength(1);
  });

  it('Edit saves the new text (checked again) and Approve sends the edited version', async () => {
    const r = await draft();
    const edited = `Short note for Nov 9–15. Spend was $${r.facts.totals.spend.current}.`;
    expect(await editReport(rdeps(), r.id, edited, 'user:maya')).toMatchObject({ ok: true, message: 'Saved. Every figure matches the data.', report: { status: 'edited' } });
    await approveAndSend(rdeps(), r.id, 'user:maya');
    expect(h.mails[0]!.text).toContain('Short note for Nov 9–15.');
  });

  it('Skip ends it without sending', async () => {
    const r = await draft();
    expect(await skipReport(rdeps(), r.id, 'user:maya')).toMatchObject({ ok: true, report: { status: 'skipped' } });
    expect((await approveAndSend(rdeps(), r.id, 'user:maya')).ok).toBe(false);
    expect(h.mails).toHaveLength(0);
  });

  it('timeout: one reminder after 24 hours, skipped after 48, never sent', async () => {
    await withSlack();
    const r = await draft();
    h.now = new Date(T0.getTime() + 23 * 3_600_000);
    expect(await processReminders(rdeps())).toEqual({ reminded: 0, skipped: 0 });
    h.now = new Date(T0.getTime() + 25 * 3_600_000);
    expect(await processReminders(rdeps())).toEqual({ reminded: 1, skipped: 0 });
    h.now = new Date(T0.getTime() + 30 * 3_600_000);
    expect(await processReminders(rdeps())).toEqual({ reminded: 0, skipped: 0 });
    h.now = new Date(T0.getTime() + 49 * 3_600_000);
    expect(await processReminders(rdeps())).toEqual({ reminded: 0, skipped: 1 });
    expect((await getReport(h.store.db, r.id))!.status).toBe('skipped');
    expect(h.slack.map((m) => m.text)).toEqual([
      expect.stringContaining('Report ready'),
      expect.stringContaining('Reminder: the report for Bright Dental Group (Nov 9–15) is waiting for approval.'),
      expect.stringContaining('was skipped: no answer within 48 hours. Nothing was sent.'),
    ]);
    expect(h.mails).toHaveLength(0);
  });

  it('a failed email is marked, then sent on retry once email works', async () => {
    const r = await draft();
    h.mailFails = true;
    expect(await approveAndSend(rdeps(), r.id, 'user:maya')).toMatchObject({ ok: false, message: expect.stringContaining('The email provider rejected the login.') });
    expect((await getReport(h.store.db, r.id))!.status).toBe('failed');
    h.mailFails = false;
    expect((await retryFailed(rdeps(), r.id, 'user:maya')).ok).toBe(true);
    expect((await getReport(h.store.db, r.id))!.status).toBe('sent');
  });

  it('refuses to send without recipients or without email', async () => {
    const r = await draft();
    await saveReportConfig(h.store.db, { ...DEFAULT_CONFIG(CLIENT), recipients: [], active: false });
    expect(await approveAndSend(rdeps(), r.id, 'x')).toMatchObject({ ok: false, message: expect.stringContaining('Add the client') });
    await saveReportConfig(h.store.db, { ...DEFAULT_CONFIG(CLIENT), recipients: ['a@b.test'], active: false });
    await h.vault.delete(KEYS.smtpPassword);
    expect(await approveAndSend(rdeps(), r.id, 'x')).toMatchObject({ ok: false, message: 'Not sent. Connect email first (Setup, then Email).' });
  });
});

describe('gate 2: an unverified figure can never be sent', () => {
  it('not from the app, not from Slack, not by the scheduler, and not after an edit that keeps a wrong figure', async () => {
    await withAi();
    await withSlack();
    h.ai = ['bad', 'bad'];
    const r = await draft();
    expect(r.status).toBe('needs_review');

    // Function and app path.
    expect(await approveAndSend(rdeps(), r.id, 'user:maya')).toMatchObject({ ok: false, message: expect.stringContaining('9999') });
    const app = createApp({ db: h.store.db, bootProblem: null, now: () => h.now, appSecret: SECRET, fetch: h.fetch, mail: h.mail });
    const owner = await app.request('/setup/owner', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: 'Maya', email: 'maya@agency.test', password: 'long enough password' }).toString(),
    });
    const cookie = `sid=${/sid=([^;]+)/.exec(owner.headers.get('set-cookie')!)![1]}`;
    const viaApp = await app.request(`/reports/${r.id}/approve`, { method: 'POST', headers: { cookie } });
    expect(viaApp.status).toBe(400);
    expect(await viaApp.text()).toContain('Not sent.');

    // Slack path: a correctly signed Approve click.
    const ts = String(Math.floor(h.now.getTime() / 1000));
    const body = `payload=${encodeURIComponent(JSON.stringify({ type: 'block_actions', user: { username: 'karim' }, actions: [{ action_id: `rapprove:${r.id}` }] }))}`;
    const sig = `v0=${createHmac('sha256', SIGNING).update(`v0:${ts}:${body}`).digest('hex')}`;
    const viaSlack = await app.request('/slack/actions', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': ts, 'x-slack-signature': sig }, body,
    });
    expect(viaSlack.status).toBe(200);

    // Scheduler path.
    h.now = new Date(T0.getTime() + 25 * 3_600_000);
    await runDueReports(rdeps());
    await processReminders(rdeps());

    // An edit that keeps a wrong figure stays blocked.
    const kept = await editReport(rdeps(), r.id, 'Leads grew by 9999.', 'user:maya');
    expect(kept).toMatchObject({ ok: true, report: { status: 'needs_review', flaggedFigures: ['9999'] } });
    expect((await approveAndSend(rdeps(), r.id, 'user:maya')).ok).toBe(false);

    expect(h.mails).toHaveLength(0);
    expect((await getReport(h.store.db, r.id))!.status).toBe('needs_review');

    // Fixing the figure makes it sendable.
    await editReport(rdeps(), r.id, `Spend was $${r.facts.totals.spend.current}.`, 'user:maya');
    expect((await approveAndSend(rdeps(), r.id, 'user:maya')).ok).toBe(true);
    expect(h.mails).toHaveLength(1);
  });
});

describe('screens', () => {
  const app = () => createApp({ db: h.store.db, bootProblem: null, now: () => h.now, appSecret: SECRET, fetch: h.fetch, mail: h.mail });
  const post = (path: string, data: Record<string, string | string[]>, cookie = '') => {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(data)) for (const one of [v].flat()) body.append(k, one);
    return app().request(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }, body: body.toString() });
  };
  const get = (path: string, cookie: string) => app().request(path, { headers: { cookie } });
  const owner = async () => {
    const res = await post('/setup/owner', { name: 'Maya', email: 'maya@agency.test', password: 'long enough password' });
    return `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie')!)![1]}`;
  };

  it('email and AI setup steps save and test; the setup page shows reporting progress', async () => {
    const cookie = await owner();
    const email = await post('/setup/email', { preset: 'gmail', user: 'reports@harbor.test', password: 'abcd efgh ijkl mnop', fromName: 'Harbor' }, cookie);
    expect(await email.text()).toContain('Sent a test email to reports@harbor.test.');
    expect(h.mails.at(-1)!.subject).toBe('Test email from your agency automations');
    expect(await h.vault.get(KEYS.smtpPassword)).toBe('abcdefghijklmnop');

    const ai = await post('/setup/ai', { provider: 'groq', apiKey: 'gsk_test', model: 'm', baseUrl: 'https://api.groq.test/openai/v1' }, cookie);
    expect(await ai.text()).toContain('Connected to Groq (free tier), model m.');

    const google = await (await get('/setup/google', cookie)).text();
    expect(google).toContain('If Google says &quot;Service account key creation is disabled&quot;');
    expect(google).toContain('Override parent&#39;s policy');

    const setup = await (await get('/setup', cookie)).text();
    expect(setup).toContain('Client reporting');
    expect(setup).toContain('Turn on reports per client');
  });

  it('a rejected model lists the models the key can use; the key is kept, so picking one needs no new paste', async () => {
    const cookie = await owner();
    const base = h.fetch;
    h.fetch = async (url, init) => {
      if (url.endsWith('/models')) {
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer gsk_test_key_1234');
        return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }, { id: 'whisper-large-v3' }, { id: 'llama-3.1-8b-instant' }] }));
      }
      if (url.includes('/chat/completions') && JSON.parse(String(init!.body)).model === 'blocked-model') {
        return new Response(JSON.stringify({ error: { message: 'The model `blocked-model` does not exist or you do not have access to it.', code: 'model_not_found' } }), { status: 404 });
      }
      return base(url, init);
    };
    const groq = { provider: 'groq', baseUrl: 'https://api.groq.test/openai/v1' };
    const rejected = await post('/setup/ai', { ...groq, apiKey: 'gsk_test_key_1234', model: 'blocked-model' }, cookie);
    expect(rejected.status).toBe(400);
    const html = await rejected.text();
    expect(html).toContain('Models your key can use');
    expect(html).toContain('data-model="llama-3.1-8b-instant"');
    expect(html).toContain('data-model="openai/gpt-oss-20b"');
    expect(html).not.toContain('whisper-large-v3');
    expect(html).toContain('Your provider said:');
    expect(html).toContain('does not exist or you do not have access to it.');
    expect(await h.vault.get(KEYS.aiKey)).toBe('gsk_test_key_1234');

    const picked = await post('/setup/ai', { ...groq, apiKey: '', model: 'llama-3.1-8b-instant' }, cookie);
    expect(await picked.text()).toContain('Connected to Groq (free tier), model llama-3.1-8b-instant.');
    h.fetch = base;
  });

  it('report settings validate; Draft now opens the report; Approve sends it; the print page renders', async () => {
    const cookie = await owner();
    const settings = `/reporting/clients/${encodeURIComponent(CLIENT)}`;
    const bad = await post(settings, { active: '1', cadence: 'weekly', sendDay: '1', sendTime: '08:00', recipients: '', tone: 'plain', kpis: ['conversions'] }, cookie);
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain('Add at least one recipient before turning reports on.');
    const ok = await post(settings, { active: '1', cadence: 'weekly', sendDay: '1', sendTime: '08:00', recipients: 'a@client.test, b@client.test', tone: 'friendly', kpis: ['cpa', 'spend'] }, cookie);
    expect(await ok.text()).toContain('Saved.');

    const drafted = await post(`${settings}/draft`, {}, cookie);
    const reportUrl = drafted.headers.get('location')!;
    expect(reportUrl).toMatch(/^\/reports\/[a-f0-9]{12}$/);
    const page = await (await get(reportUrl, cookie)).text();
    expect(page).toContain('Bright Dental Group · Nov 9–15');
    expect(page).toContain('Approve and send');
    const sent = await post(`${reportUrl}/approve`, {}, cookie);
    expect(await sent.text()).toContain('Sent to a@client.test, b@client.test.');
    const print = await (await get(`${reportUrl}/print`, cookie)).text();
    expect(print).toContain('Print or save as PDF');
    const again = await post(`${settings}/draft`, {}, cookie);
    expect(again.headers.get('location')).toBe(`${reportUrl}?existing=1`);
  });

  it('Settings saves agency details and the digest contact line switch', async () => {
    const cookie = await owner();
    const res = await post('/settings', { name: 'Harbor Live', timezone: 'Africa/Algiers', currency: 'EUR', checkTime: '06:30' }, cookie);
    expect(await res.text()).toContain('Settings saved.');
    const row = (await h.store.db.query<{ timezone: string; currency: string; check_time: string; contact_line_enabled: boolean }>(
      `SELECT timezone, currency, check_time, contact_line_enabled FROM agency WHERE id = 'main'`))[0];
    expect(row).toEqual({ timezone: 'Africa/Algiers', currency: 'EUR', check_time: '06:30', contact_line_enabled: false });
  });

  it('the app remembers its address from the owner’s visits, for the Edit link in Slack', async () => {
    const cookie = await owner();
    await app().request('https://watch.up.railway.app/reporting', { headers: { cookie } });
    expect((await h.store.db.query<{ app_url: string }>(`SELECT app_url FROM agency WHERE id = 'main'`))[0]!.app_url).toBe('https://watch.up.railway.app');
  });
});
