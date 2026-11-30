// Phase 9 gate 3 and 4: Slack button requests are verified and change alert state (recording who);
// the daily schedule runs once per period. Plus the Rules, Clients and watcher screens.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localTime } from '../src/domain/localtime.js';
import { parseSlackAction, verifySlackSignature } from '../src/outputs/slack.js';
import { claimScheduledRun, isDue, scheduledRunId, tick } from '../src/scheduler/index.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { createApp } from '../src/web/app.js';
import { resetLoginLimits } from '../src/web/auth.js';
import { createVault } from '../src/web/vault.js';
import { formFor, parseRuleForm } from '../src/watcher/rules-config.js';
import { runWatcher } from '../src/watcher/run.js';
import { closeStore, emptyStore } from './runner-helpers.js';
import { SECRET, T0, deps, liveClientId, metaFetch, metaFixture, setupLiveAgency } from './live-helpers.js';

const SIGNING = '0123456789abcdef0123456789abcdef';
const nowSec = Math.floor(T0.getTime() / 1000);

let store: PostgresStore;
beforeEach(async () => {
  store = await emptyStore();
  resetLoginLimits();
});
afterEach(() => closeStore(store));

describe('local time and due checks', () => {
  it('converts an instant to the agency date and clock time', () => {
    expect(localTime(new Date('2026-11-16T05:30:00Z'), 'Africa/Algiers')).toEqual({ date: '2026-11-16', time: '06:30' });
    expect(localTime(new Date('2026-11-16T02:00:00Z'), 'America/New_York')).toEqual({ date: '2026-11-15', time: '21:00' });
    expect(isDue('06:59', '07:00')).toBe(false);
    expect(isDue('07:00', '07:00')).toBe(true);
  });
});

describe('scheduler', () => {
  it('claims a period once: a second claim for the same day is rejected', async () => {
    await setupLiveAgency(store.db);
    expect(await claimScheduledRun(store.db, '2026-11-16', '07:00', T0, 'UTC')).toBe(scheduledRunId('2026-11-16', '07:00'));
    expect(await claimScheduledRun(store.db, '2026-11-16', '07:00', T0, 'UTC')).toBeNull();
    expect(await claimScheduledRun(store.db, '2026-11-17', '07:00', T0, 'UTC')).toBe(scheduledRunId('2026-11-17', '07:00'));
  });

  it('moving the check time later the same day schedules one more run; moving it earlier does not', async () => {
    const vault = await setupLiveAgency(store.db); // timezone UTC, check time 07:00
    const fx = metaFixture();
    expect(await tick(deps(store.db, vault, metaFetch(fx), new Date('2026-11-16T10:10:00Z')))).toBe('ran');
    await store.db.query(`UPDATE agency SET check_time = '11:22'`);
    expect(await tick(deps(store.db, vault, metaFetch(fx), new Date('2026-11-16T11:21:00Z')))).toBe('not_due');
    expect(await tick(deps(store.db, vault, metaFetch(fx), new Date('2026-11-16T11:22:00Z')))).toBe('ran');
    expect(await tick(deps(store.db, vault, metaFetch(fx), new Date('2026-11-16T11:40:00Z')))).toBe('already_claimed');
    await store.db.query(`UPDATE agency SET check_time = '09:00'`);
    expect(await tick(deps(store.db, vault, metaFetch(fx), new Date('2026-11-16T12:00:00Z')))).toBe('already_claimed');
    expect((await store.db.query(`SELECT 1 FROM runs WHERE trigger = 'schedule'`)).length).toBe(2);
  });

  it('runs when due, then never again that day; manual runs are not blocked', async () => {
    expect(await tick(deps(store.db, createVault(store.db, SECRET, () => T0), metaFetch(metaFixture())))).toBe('no_agency');
    const vault = await setupLiveAgency(store.db); // timezone UTC, check time 07:00
    const fx = metaFixture();
    const early = new Date('2026-11-16T06:59:00Z');
    expect(await tick(deps(store.db, vault, metaFetch(fx), early))).toBe('not_due');
    expect(await tick(deps(store.db, vault, metaFetch(fx), T0))).toBe('ran');
    expect(await tick(deps(store.db, vault, metaFetch(fx), new Date('2026-11-16T09:00:00Z')))).toBe('already_claimed');
    const run = (await store.db.query<{ trigger: string; status: string; clients_checked: number }>(
      `SELECT trigger, status, clients_checked FROM runs WHERE id = $1`, [scheduledRunId('2026-11-16', '07:00')],
    ))[0];
    expect(run).toEqual({ trigger: 'schedule', status: 'ok', clients_checked: 5 });
    await runWatcher(deps(store.db, vault, metaFetch(fx)), { checkDate: '2026-11-16' });
    expect((await store.db.query(`SELECT 1 FROM runs WHERE check_date = '2026-11-16'`)).length).toBe(2);
  });

  it('does nothing (and claims nothing) when no client is watched', async () => {
    const vault = await setupLiveAgency(store.db);
    await store.db.query(`UPDATE clients SET watched = FALSE`);
    expect(await tick(deps(store.db, vault, metaFetch(metaFixture())))).toBe('nothing_to_check');
    expect((await store.db.query(`SELECT 1 FROM runs`)).length).toBe(0);
  });
});

describe('Slack request verification', () => {
  const sign = (body: string, ts = String(nowSec), secret = SIGNING) =>
    `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`;

  it('accepts a correct signature and rejects forged, stale or missing ones', () => {
    const body = 'payload=%7B%7D';
    expect(verifySlackSignature(SIGNING, String(nowSec), body, sign(body), nowSec)).toBe(true);
    expect(verifySlackSignature(SIGNING, String(nowSec), body, sign(body, String(nowSec), 'f'.repeat(32)), nowSec)).toBe(false);
    expect(verifySlackSignature(SIGNING, String(nowSec), body + 'x', sign(body), nowSec)).toBe(false);
    expect(verifySlackSignature(SIGNING, String(nowSec - 301), body, sign(body, String(nowSec - 301)), nowSec)).toBe(false);
    expect(verifySlackSignature(SIGNING, undefined, body, sign(body), nowSec)).toBe(false);
    expect(verifySlackSignature('', String(nowSec), body, sign(body, String(nowSec), ''), nowSec)).toBe(false);
  });

  it('reads ack and snooze buttons', () => {
    const p = (actionId: string) => JSON.stringify({ type: 'block_actions', user: { username: 'karim' }, actions: [{ action_id: actionId }], response_url: 'https://hooks.slack.com/actions/T/1/x' });
    expect(parseSlackAction(p('ack:254f'))).toEqual({ kind: 'ack', alertId: '254f', user: 'slack:karim', responseUrl: 'https://hooks.slack.com/actions/T/1/x' });
    expect(parseSlackAction(p('snooze7:254f'))).toMatchObject({ kind: 'snooze', days: 7 });
    expect(parseSlackAction(p('delete:254f'))).toBeNull();
    expect(parseSlackAction('not json')).toBeNull();
  });

  describe('/slack/actions', () => {
    const responses: { url: string; body: string }[] = [];
    const app = () => createApp({
      db: store.db, bootProblem: null, now: () => T0, appSecret: SECRET,
      fetch: async (url, init) => {
        responses.push({ url, body: String(init?.body ?? '') });
        return new Response('ok');
      },
    });
    const post = (actionId: string, opts: { forge?: boolean; ts?: number } = {}) => {
      const payload = JSON.stringify({ type: 'block_actions', user: { username: 'karim' }, actions: [{ action_id: actionId }], response_url: 'https://hooks.slack.com/actions/T/1/x' });
      const body = `payload=${encodeURIComponent(payload)}`;
      const ts = String(opts.ts ?? nowSec);
      return app().request('/slack/actions', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-slack-request-timestamp': ts,
          'x-slack-signature': sign(body, ts, opts.forge ? 'f'.repeat(32) : SIGNING),
        },
        body,
      });
    };

    it('a valid Acknowledge click changes the alert and records who; a forged one changes nothing', async () => {
      const vault = await setupLiveAgency(store.db);
      await vault.set('slack.signing_secret', SIGNING);
      await runWatcher(deps(store.db, vault, metaFetch(metaFixture())), { checkDate: '2026-11-16' });
      const id = (await store.listLiveAlerts()).find((a) => a.adsetId === 'meta:nv-2')!.id;

      expect((await post(`ack:${id}`, { forge: true })).status).toBe(401);
      expect((await store.getAlert(id))?.status).toBe('open');
      expect((await post(`ack:${id}`, { ts: nowSec - 600 })).status).toBe(401);

      expect((await post(`ack:${id}`)).status).toBe(200);
      const row = (await store.db.query<{ status: string; acknowledged_by: string }>(`SELECT status, acknowledged_by FROM alerts WHERE id = $1`, [id]))[0];
      expect(row).toEqual({ status: 'acknowledged', acknowledged_by: 'slack:karim' });
      expect(JSON.parse(responses.at(-1)!.body)).toMatchObject({ response_type: 'ephemeral', text: `Alert ${id} acknowledged. It stays hidden while it keeps firing.` });
    });

    it('a Snooze 3 days click snoozes through last seen + 3', async () => {
      const vault = await setupLiveAgency(store.db);
      await vault.set('slack.signing_secret', SIGNING);
      await runWatcher(deps(store.db, vault, metaFetch(metaFixture())), { checkDate: '2026-11-16' });
      const id = (await store.listLiveAlerts())[0]!.id;
      expect((await post(`snooze3:${id}`)).status).toBe(200);
      expect(await store.getAlert(id)).toMatchObject({ status: 'snoozed', snoozedUntil: '2026-11-19' });
    });
  });
});

describe('watcher screens', () => {
  const app = (fetchImpl = metaFetch(metaFixture())) => createApp({ db: store.db, bootProblem: null, now: () => T0, appSecret: SECRET, fetch: fetchImpl });
  const post = (path: string, data: Record<string, string>, cookie = '') =>
    app().request(path, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(data).toString(),
    });
  const get = (path: string, cookie: string) => app().request(path, { headers: { cookie } });
  async function owner(): Promise<string> {
    const res = await post('/setup/owner', { name: 'Maya', email: 'maya@agency.test', password: 'long enough password' });
    return `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie')!)![1]}`;
  }

  it('rule forms turn plain numbers into params and reject bad ones in plain words', () => {
    expect(parseRuleForm(formFor('cpa_over'), { limit_cents: '70', window_days: '5', min_spend_cents: '200' }))
      .toEqual({ ok: true, params: { limit_cents: 7000, window_days: 5, min_spend_cents: 20000 } });
    expect(parseRuleForm(formFor('cpa_over'), { limit_cents: '', window_days: '5', min_spend_cents: '200' }))
      .toEqual({ ok: false, error: 'Enter a number for the CPA limit.' });
    expect(parseRuleForm(formFor('no_delivery'), { days: '2.5' })).toEqual({ ok: false, error: 'Use a whole number for the number of days.' });
    expect(parseRuleForm(formFor('no_delivery'), { days: '0' })).toEqual({ ok: false, error: 'The number of days must be at least 1.' });
  });

  it('the agency gets default rules; the Rules page saves numbers and on/off', async () => {
    const cookie = await owner();
    await post('/setup/agency', { name: 'Harbor', timezone: 'UTC', currency: 'USD', checkTime: '07:00' }, cookie);
    expect((await store.db.query(`SELECT 1 FROM watch_rules WHERE agency_id = 'main'`)).length).toBe(5);
    const page = await (await get('/rules', cookie)).text();
    expect(page).toContain('Tell me when an active ad set spends nothing for');
    const form: Record<string, string> = {
      'daily_spend_over:cap_cents': '250', 'daily_spend_over:tolerance_pct': '5', 'daily_spend_over:active': '1',
      'cpa_over:limit_cents': '60', 'cpa_over:window_days': '5', 'cpa_over:min_spend_cents': '200',
      'no_delivery:days': '3', 'no_delivery:active': '1',
      'ctr_under:floor_pct': '0.6', 'ctr_under:window_days': '7', 'ctr_under:min_impressions': '2000', 'ctr_under:active': '1',
      'budget_pace:tolerance_pct': '10', 'budget_pace:active': '1',
    };
    expect((await post('/rules', form, cookie)).status).toBe(200);
    const rules = await store.db.query<{ id: string; params: Record<string, number>; active: boolean }>(`SELECT id, params, active FROM watch_rules ORDER BY id`);
    expect(rules.find((r) => r.id === 'main-daily_spend_over')).toMatchObject({ params: { cap_cents: 25000, tolerance_pct: 5 }, active: true });
    expect(rules.find((r) => r.id === 'main-cpa_over')).toMatchObject({ params: { limit_cents: 6000 }, active: false });
    const bad = await post('/rules', { ...form, 'no_delivery:days': 'abc' }, cookie);
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain('Enter a number for the number of days.');
  });

  it('Clients: discovered Meta accounts can be watched with a budget; a client can override one rule', async () => {
    const cookie = await owner();
    await setupLiveAgency(store.db);
    await store.db.query(`DELETE FROM clients`);
    const list = await (await get('/clients', cookie)).text();
    expect(list).toContain('Northwind Outdoor');
    const saved = await post('/clients', { 'watch:meta:act_1': '1', 'budget:meta:act_1': '9,000' }, cookie);
    expect(await saved.text()).toContain('Saved.');
    expect((await store.db.query<{ id: string; watched: boolean; monthly_budget_cents: number }>(`SELECT id, watched, monthly_budget_cents FROM clients`)))
      .toEqual([{ id: 'meta:act_1', watched: true, monthly_budget_cents: 900000 }]);

    const override = await post(`/clients/${encodeURIComponent('meta:act_1')}`, {
      'cpa_over:mode': 'own', 'cpa_over:limit_cents': '45', 'cpa_over:window_days': '5', 'cpa_over:min_spend_cents': '200',
      'no_delivery:mode': 'off', 'no_delivery:days': '3',
    }, cookie);
    expect(override.status).toBe(200);
    const own = await store.db.query<{ rule_type: string; active: boolean; params: Record<string, number> }>(
      `SELECT rule_type, active, params FROM watch_rules WHERE client_id = 'meta:act_1' ORDER BY rule_type`);
    expect(own).toEqual([
      { rule_type: 'cpa_over', active: true, params: { limit_cents: 4500, window_days: 5, min_spend_cents: 20000 } },
      { rule_type: 'no_delivery', active: false, params: { days: 3 } },
    ]);
  });

  it('Run check now shows the digest with Acknowledge and Snooze; both work from the app and record who', async () => {
    const cookie = await owner();
    await setupLiveAgency(store.db);
    expect((await post('/watcher/run', {}, cookie)).headers.get('location')).toBe('/watcher');
    const page = await (await get('/watcher', cookie)).text();
    expect(page).toContain('Morning check · <span class="fig">5</span> accounts');
    expect(page).toContain('Acknowledge');
    const id = (await store.listLiveAlerts()).find((a) => a.clientId === liveClientId('nova'))!.id;
    await post(`/alerts/${id}/ack`, {}, cookie);
    expect((await store.db.query<{ acknowledged_by: string }>(`SELECT acknowledged_by FROM alerts WHERE id = $1`, [id]))[0]!.acknowledged_by).toBe('user:maya@agency.test');
    const other = (await store.listLiveAlerts()).find((a) => a.status === 'open')!.id;
    await post(`/alerts/${other}/snooze`, { days: '7' }, cookie);
    expect(await store.getAlert(other)).toMatchObject({ status: 'snoozed', snoozedUntil: '2026-11-23' }); // last seen 11-16 + 7
    const history = await (await get('/watcher/history', cookie)).text();
    expect(history).toContain('Run by hand');
  });
});
