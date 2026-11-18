// Phase 8 gate: every connection kind passes and fails the way docs/SETUP_FLOW.md says, the wizard and
// Connections page work end to end, sample data loads and goes, and no raw error ever reaches the screen.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERRORS, describeError } from '../src/connections/errors.js';
import { safeTest, type FetchLike } from '../src/connections/types.js';
import { testMeta } from '../src/connectors/meta.js';
import {
  listSlackChannels, slackManifest, slackManifestUrl, testSlackPost, testSlackToken, validateSigningSecret,
} from '../src/outputs/slack.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { createApp } from '../src/web/app.js';
import { resetLoginLimits } from '../src/web/auth.js';
import { closeStore, emptyStore } from './runner-helpers.js';

const SECRET = 'test-app-secret-0123456789abcdef';
const T0 = new Date('2026-11-18T09:00:00.000Z');
const META_TOKEN = 'EAAGm0PX4ZCpsBAFAKE-test-token-for-fixtures-1234567890abcdef';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake fetch that answers by URL substring, recording every call. */
function fakeFetch(routes: Record<string, (url: string, init?: RequestInit) => Response | Promise<Response>>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) throw new Error(`unexpected request ${url}`);
    return routes[key]!(url, init);
  };
  return Object.assign(fn, { calls });
}

const META_OK = {
  'me/adaccounts?fields': () => json({
    data: [{ id: 'act_1', name: 'Northwind Outdoor' }, { id: 'act_2', name: 'Bright Dental' }],
    paging: { next: 'https://graph.facebook.com/v23.0/me/adaccounts?after=2' },
  }),
  'me/adaccounts?after=2': () => json({ data: [{ id: 'act_3', name: 'Nova Analytics' }] }),
};

const metaError = (code: number, subcode?: number) => () =>
  json({ error: { code, error_subcode: subcode, message: 'raw meta detail', type: 'OAuthException' } }, 400);

describe('error catalogue', () => {
  const setupFlow = readFileSync(new URL('../docs/SETUP_FLOW.md', import.meta.url), 'utf8');

  it('every entry has a message and a fix, and every connection code is documented in SETUP_FLOW.md', () => {
    for (const [code, e] of Object.entries(ERRORS)) {
      expect(e.message.length, code).toBeGreaterThan(5);
      expect(e.fix.length, code).toBeGreaterThan(5);
      if (code !== 'unknown') expect(setupFlow, code).toContain(`\`${code}\``);
    }
  });

  it('fills placeholders and never uses exclamation marks', () => {
    expect(describeError('slack_not_in_channel', { channel: 'digest' }).message).toBe("The app isn't in #digest, and it's private.");
    for (const e of Object.values(ERRORS)) expect(e.message + e.fix).not.toContain('!');
  });
});

describe('Meta Ads test', () => {
  it('passes and lists every ad account across pages', async () => {
    const f = fakeFetch(META_OK);
    const r = await testMeta(META_TOKEN, f);
    expect(r).toMatchObject({ ok: true, summary: 'Found 3 ad accounts: Northwind Outdoor, Bright Dental, Nova Analytics.' });
    expect(f.calls[0]!.url).not.toContain(META_TOKEN);
    expect((f.calls[0]!.init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${META_TOKEN}`);
  });

  it.each([
    ['meta_token_invalid', metaError(190)],
    ['meta_token_expired', metaError(190, 463)],
    ['meta_missing_ads_read', metaError(200)],
    ['meta_missing_ads_read', metaError(10)],
    ['meta_rate_limited', metaError(17)],
    ['meta_no_ad_accounts', () => json({ data: [] })],
  ])('fails with %s', async (code, handler) => {
    const r = await testMeta(META_TOKEN, fakeFetch({ 'me/adaccounts': handler }));
    expect(r).toMatchObject({ ok: false, code, message: ERRORS[code as keyof typeof ERRORS].message });
  });

  it('rejects an obviously wrong token without calling Meta', async () => {
    const f = fakeFetch({});
    expect(await testMeta('abc', f)).toMatchObject({ ok: false, code: 'meta_token_invalid' });
    expect(f.calls).toHaveLength(0);
  });

  it('an unknown failure becomes the generic message, with the raw detail kept for the log only', async () => {
    const { result, raw } = await safeTest('testing Meta Ads', () =>
      testMeta(META_TOKEN, fakeFetch({ 'me/adaccounts': () => new Response('<html>Bad gateway SECRET-BODY</html>', { status: 502 }) })),
    );
    expect(result).toMatchObject({ ok: false, code: 'unknown', message: 'Something went wrong while testing Meta Ads. Nothing was changed.' });
    expect(JSON.stringify(result)).not.toContain('SECRET-BODY');
    expect(raw).toBeTruthy();
  });
});

describe('Slack test', () => {
  const token = 'xoxb-1111-2222-fixture';

  it('checks the token', async () => {
    const ok = await testSlackToken(token, fakeFetch({ 'auth.test': () => json({ ok: true, team: 'Harbor', user_id: 'U1' }) }));
    expect(ok).toMatchObject({ ok: true, summary: 'Connected to the Harbor workspace.' });
    expect(await testSlackToken(token, fakeFetch({ 'auth.test': () => json({ ok: false, error: 'invalid_auth' }) })))
      .toMatchObject({ ok: false, code: 'slack_invalid_auth' });
    expect(await testSlackToken('xoxp-user-token', fakeFetch({}))).toMatchObject({ ok: false, code: 'slack_invalid_auth' });
  });

  it('lists channels, and reports a missing scope by name', async () => {
    const list = await listSlackChannels(token, fakeFetch({
      'conversations.list': () => json({ ok: true, channels: [{ id: 'C2', name: 'zeta' }, { id: 'C1', name: 'alpha', is_private: true }] }),
    }));
    expect(list).toEqual([{ id: 'C1', name: 'alpha', isPrivate: true }, { id: 'C2', name: 'zeta', isPrivate: false }]);
    const missing = await listSlackChannels(token, fakeFetch({ 'conversations.list': () => json({ ok: false, error: 'missing_scope', needed: 'groups:read' }) }));
    expect(missing).toMatchObject({ ok: false, code: 'slack_missing_scope', message: 'The Slack app is missing a permission: groups:read.' });
  });

  it('joins a public channel, then posts; a private channel it is not in gives the invite fix', async () => {
    const f = fakeFetch({ 'conversations.join': () => json({ ok: true }), 'chat.postMessage': () => json({ ok: true }) });
    expect(await testSlackPost(token, { id: 'C2', name: 'digest', isPrivate: false }, f))
      .toMatchObject({ ok: true, summary: 'Posted a test message in #digest.' });
    expect(f.calls.map((c) => c.url.split('/').pop())).toEqual(['conversations.join', 'chat.postMessage']);

    const priv = await testSlackPost(token, { id: 'C9', name: 'leads', isPrivate: true },
      fakeFetch({ 'chat.postMessage': () => json({ ok: false, error: 'not_in_channel' }) }));
    expect(priv).toMatchObject({ ok: false, code: 'slack_not_in_channel', fix: 'In Slack, open #leads and type /invite @Agency automations. Then test again.' });

    const gone = await testSlackPost(token, { id: 'C9', name: 'old', isPrivate: true },
      fakeFetch({ 'chat.postMessage': () => json({ ok: false, error: 'channel_not_found' }) }));
    expect(gone).toMatchObject({ ok: false, code: 'slack_channel_missing' });
  });

  it('validates the signing secret format', () => {
    expect(validateSigningSecret('0123456789abcdef0123456789abcdef')).toBeNull();
    expect(validateSigningSecret('not-a-secret')).toMatchObject({ ok: false, code: 'slack_bad_signing_secret' });
  });

  it('the manifest link carries this instance’s interactivity URL and the bot scopes', () => {
    const m = slackManifest('https://watch.up.railway.app') as { settings: { interactivity: { request_url: string } }; oauth_config: { scopes: { bot: string[] } } };
    expect(m.settings.interactivity.request_url).toBe('https://watch.up.railway.app/slack/actions');
    expect(m.oauth_config.scopes.bot).toEqual(expect.arrayContaining(['chat:write', 'channels:join', 'groups:read']));
    const url = slackManifestUrl('https://watch.up.railway.app');
    expect(url.startsWith('https://api.slack.com/apps?new_app=1&manifest_json=')).toBe(true);
    expect(decodeURIComponent(url)).toContain('https://watch.up.railway.app/slack/actions');
  });
});

describe('wizard, connections page and sample data (through the app)', () => {
  let store: PostgresStore;
  let fetchImpl: FetchLike;
  beforeEach(async () => {
    store = await emptyStore();
    resetLoginLimits();
    fetchImpl = fakeFetch(META_OK);
  });
  afterEach(() => closeStore(store));

  const app = () => createApp({ db: store.db, bootProblem: null, now: () => T0, appSecret: SECRET, fetch: (u, i) => fetchImpl(u, i) });
  const post = (path: string, data: Record<string, string>, cookie = '') =>
    app().request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(data).toString(),
    });
  const get = (path: string, cookie: string) => app().request(path, { headers: { cookie } });

  async function ownerCookie(): Promise<string> {
    const res = await post('/setup/owner', { name: 'Maya', email: 'maya@agency.test', password: 'long enough password' });
    const cookie = `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie')!)![1]}`;
    await post('/setup/agency', { name: 'Harbor Media', timezone: 'Africa/Algiers', currency: 'USD', checkTime: '07:00' }, cookie);
    return cookie;
  }

  it('Meta step: save and test lists the accounts, stores the token encrypted, and marks the connection ok', async () => {
    const cookie = await ownerCookie();
    const page = await post('/setup/meta', { token: META_TOKEN }, cookie);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Found 3 ad accounts: Northwind Outdoor, Bright Dental, Nova Analytics.');
    const raw = await store.db.query<{ value_encrypted: string; last4: string }>(`SELECT value_encrypted, last4 FROM settings WHERE key = 'meta_ads.token'`);
    expect(raw[0]!.value_encrypted).not.toContain(META_TOKEN);
    expect(raw[0]!.last4).toBe('cdef');
    const conns = await (await get('/connections', cookie)).text();
    expect(conns).toContain('Connected');
    // Not ready until a client is watched; the discovered accounts wait on the Clients page.
    expect(await (await get('/', cookie)).text()).not.toContain('>Ready<');
    const clients = await (await get('/clients', cookie)).text();
    for (const n of ['Northwind Outdoor', 'Bright Dental', 'Nova Analytics']) expect(clients).toContain(n);
  });

  it('a failing Meta test shows the catalogue message and fix, and Connections says it needs attention', async () => {
    const cookie = await ownerCookie();
    fetchImpl = fakeFetch({ 'me/adaccounts': metaError(190, 463) });
    const page = await post('/setup/meta', { token: META_TOKEN }, cookie);
    expect(page.status).toBe(400);
    const html = await page.text();
    expect(html).toContain('This token has expired.');
    expect(html).toContain('with expiry set to Never');
    expect(html).not.toContain('raw meta detail');
    expect(await (await get('/connections', cookie)).text()).toContain('Needs attention');
  });

  it('retesting from Connections uses the saved token; an unknown error shows only the generic message', async () => {
    const cookie = await ownerCookie();
    await post('/setup/meta', { token: META_TOKEN }, cookie);
    fetchImpl = async () => {
      throw new Error('ECONNRESET while reading SECRET-RAW-DETAIL');
    };
    const res = await post('/connections/meta_ads/test', {}, cookie);
    const html = await res.text();
    expect(html).toContain('Something went wrong while testing Meta Ads. Nothing was changed.');
    expect(html).toContain('contact TheDarkHorse at mohammed@thedarkhorse.dev');
    expect(html).not.toContain('SECRET-RAW-DETAIL');
    expect(html).not.toContain('ECONNRESET');
  });

  it('Slack step: token and secret, channel list, then the test message', async () => {
    const cookie = await ownerCookie();
    fetchImpl = fakeFetch({
      'auth.test': () => json({ ok: true, team: 'Harbor', user_id: 'U1' }),
      'conversations.list': () => json({ ok: true, channels: [{ id: 'C1', name: 'morning-digest' }] }),
      'conversations.join': () => json({ ok: true }),
      'chat.postMessage': () => json({ ok: true }),
    });
    const setup = await (await get('/setup/slack', cookie)).text();
    expect(setup).toContain('https://api.slack.com/apps?new_app=1&amp;manifest_json=');
    const saved = await post('/setup/slack', { botToken: 'xoxb-1-2-fixture', signingSecret: '0123456789abcdef0123456789abcdef' }, cookie);
    const savedHtml = await saved.text();
    expect(savedHtml).toContain('Connected to the Harbor workspace. Now pick the channel.');
    expect(savedHtml).toContain('#morning-digest');
    const tested = await post('/setup/slack/channel', { channel: 'C1' }, cookie);
    expect(await tested.text()).toContain('Posted a test message in #morning-digest.');
    expect((await store.db.query(`SELECT 1 FROM settings WHERE key IN ('slack.bot_token', 'slack.signing_secret')`)).length).toBe(2);
  });

  it('Slack step: a bad signing secret is caught before anything is saved', async () => {
    const cookie = await ownerCookie();
    fetchImpl = fakeFetch({ 'auth.test': () => json({ ok: true, team: 'Harbor' }) });
    const res = await post('/setup/slack', { botToken: 'xoxb-1-2-fixture', signingSecret: 'nope' }, cookie);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('doesn&#39;t look like a Slack signing secret');
    expect((await store.db.query(`SELECT 1 FROM settings WHERE key LIKE 'slack.%'`)).length).toBe(0);
  });

  it('sample data: one click loads it and shows the labelled digest; one click removes it, real data stays', async () => {
    const cookie = await ownerCookie();
    const loaded = await post('/sample/load', {}, cookie);
    expect(loaded.headers.get('location')).toBe('/watcher/sample');
    const digest = await (await get('/watcher/sample', cookie)).text();
    expect(digest).toContain('Morning check · <span class="fig">5</span> accounts · <span class="fig">5</span> alerts across <span class="fig">4</span> accounts');
    expect(digest).toContain('Sample data');
    expect(digest).toContain('Implants – Broad');
    // The real agency's watcher has no runs of its own.
    expect(await (await get('/watcher', cookie)).text()).toContain('No checks yet');

    await post('/sample/remove', {}, cookie);
    expect((await get('/watcher/sample', cookie)).headers.get('location')).toBe('/watcher');
    expect((await store.listAgencies()).map((a) => a.id)).toEqual(['main']);
    expect(await store.listClients()).toEqual([]);
  });

  it('members cannot open setup, connections or sample actions', async () => {
    const cookie = await ownerCookie();
    const invite = await (await post('/team/invite', {}, cookie)).text();
    const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(invite)![1];
    const joined = await post(`/invite/${token}`, { name: 'Karim', email: 'karim@agency.test', password: 'member password 12' });
    const member = `sid=${/sid=([^;]+)/.exec(joined.headers.get('set-cookie')!)![1]}`;
    for (const path of ['/setup', '/connections', '/setup/meta', '/setup/slack']) {
      expect((await get(path, member)).status, path).toBe(403);
    }
    expect((await post('/sample/load', {}, member)).status).toBe(403);
    expect((await get('/watcher', member)).status).toBe(200);
  });
});
