// Watcher routes: clients, rules, Google Ads script and ingest, CSV upload, run now, history,
// acknowledge and snooze (in the app and from Slack buttons).
import { randomBytes } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { getConnection, recordTest, updateDetails } from '../connections/store.js';
import type { FetchLike, TestResult } from '../connections/types.js';
import { CSV_FIELDS, guessMapping, importCsv, parseCsv, sameHeaders, type CsvMapping } from '../connectors/csv.js';
import { applyIngest, checkIngestKey, googleAdsScript, googleAdsStatus, INGEST_HEADER, parseIngest } from '../connectors/google-ads.js';
import { META_SOURCE, type MetaAdAccount } from '../connectors/meta.js';
import { localTime } from '../domain/localtime.js';
import type { Run, RuleType } from '../domain/types.js';
import { digestForRun } from '../digest/load.js';
import { parseSlackAction, verifySlackSignature } from '../outputs/slack.js';
import { acknowledge, snooze } from '../runner/actions.js';
import type { Db } from '../store/db.js';
import { getLiveClient, listLiveClients, updateClientSettings, upsertDiscoveredClient } from '../store/live.js';
import { createPostgresStore } from '../store/postgres.js';
import {
  ensureDefaultRules, formFor, listAgencyRules, parseRuleForm, RULE_FORMS, saveAgencyRule, saveClientRule,
} from '../watcher/rules-config.js';
import { runWatcher } from '../watcher/run.js';
import { approveAndSend, skipReport } from '../reporting/run.js';
import { cancelOnboarding, confirmDuplicate } from '../onboarding/run.js';
import type { TransportFactory } from '../outputs/email.js';
import { getMainAgency, MAIN_AGENCY_ID } from './agency.js';
import type { User } from './auth.js';
import { DigestView, type AlertState } from './digest-view.js';
import { loadSparks } from './sparks.js';
import { hasSample } from './sample.js';
import { createVault } from './vault.js';
import {
  ClientRulesPage, ClientsPage, CsvStepPage, GoogleAdsStepPage, HistoryPage, RulesPage, WatcherHeader, type ClientRowView,
} from './watcher-pages.js';

export const KEYS = {
  ingest: 'google_ads.ingest_key',
  slackSigningSecret: 'slack.signing_secret',
  csvMapping: 'csv.mapping',
} as const;

type Env = { Variables: { user: User | null; theme: 'system' | 'light' | 'dark' } };
type Render = (c: Context<Env>, title: string, body: Child, opts?: { status?: number; current?: string; narrow?: boolean }) => Response | Promise<Response>;

export interface WatcherRouteContext {
  db: Db;
  appSecret: string;
  now: () => Date;
  fetch: FetchLike;
  render: Render;
  requireOwner: (c: Context<Env>) => Promise<Response | null>;
  field: (body: Record<string, unknown>, name: string) => string;
  origin: (c: Context<Env>) => string;
  mail?: TransportFactory;
}

const MAX_CSV_BYTES = 5 * 1024 * 1024;

export function registerWatcherRoutes(app: Hono<Env>, ctx: WatcherRouteContext): void {
  const { db, now, render, requireOwner, field } = ctx;
  const store = createPostgresStore(db);
  const vault = () => createVault(db, ctx.appSecret, now);
  const deps = () => ({ db, vault: vault(), fetch: ctx.fetch, now });
  const today = async (): Promise<string> => {
    const agency = await getMainAgency(db);
    return localTime(now(), agency?.timezone ?? 'UTC').date;
  };
  const currency = async () => (await getMainAgency(db))?.currency ?? 'USD';
  const back = (c: Context<Env>, fallback: string) => {
    const ref = c.req.header('referer');
    try {
      return ref && new URL(ref).host === new URL(c.req.url).host ? new URL(ref).pathname : fallback;
    } catch {
      return fallback;
    }
  };

  // ---------- Watcher digest, run now, history ----------
  /** Each alert's state now, for the alerts in one run. */
  const alertStates = async (runId: string): Promise<Record<string, AlertState>> => {
    const rows = await db.query<{ id: string; status: AlertState['status']; snoozed_until: string | null }>(
      'SELECT a.id, a.status, a.snoozed_until FROM alerts a JOIN run_items i ON i.alert_id = a.id WHERE i.run_id = $1',
      [runId],
    );
    return Object.fromEntries(rows.map((r) => [r.id, { status: r.status, snoozedUntil: r.snoozed_until }]));
  };
  app.get('/watcher', async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/login', 303);
    const run = await store.getLatestRun(MAIN_AGENCY_ID);
    const isOwner = user.role === 'owner';
    const sample = await hasSample(store);
    const body = run && run.status !== 'running' ? (
      <div class="stack">
        <div class="strip"><span>Morning check</span><span>Check for {run.checkDate} · ran {run.finishedAt.slice(11, 16)} UTC</span></div>
        <WatcherHeader isOwner={isOwner} />
        <DigestView digest={await digestForRun(store, run, false)} actions states={await alertStates(run.id)} sparks={await loadSparks(store, run, await currency())} />
        {sample ? <p><a href="/watcher/sample">View the sample digest</a></p> : null}
      </div>
    ) : (
      <div class="stack">
        <WatcherHeader isOwner={isOwner} />
        <div class="card stack">
          <h2>{run ? 'A check is running' : 'No checks yet'}</h2>
          <p class="muted">{run ? 'Refresh in a minute.' : 'Once your accounts are connected and watched, the check runs every morning. You can also run it now.'}</p>
          {isOwner && !run ? <p><a class="btn" href="/clients">Choose clients to watch</a></p> : null}
        </div>
        {sample ? <p><a href="/watcher/sample">View the sample digest</a></p> : null}
      </div>
    );
    return render(c, 'Morning watcher', body, { current: '/watcher' });
  });

  app.post('/watcher/run', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    await ensureDefaultRules(db);
    await runWatcher(deps(), { checkDate: await today() });
    return c.redirect('/watcher', 303);
  });

  app.get('/watcher/history', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const rows = await db.query<{ id: string; check_date: string; started_at: string; finished_at: string; status: string; clients_checked: number; clients_failed: number; trigger: string }>(
      `SELECT * FROM runs WHERE agency_id = $1 ORDER BY check_date DESC, seq DESC LIMIT 60`, [MAIN_AGENCY_ID],
    );
    const runs = rows.map((r) => ({
      id: r.id, checkDate: r.check_date, startedAt: r.started_at, finishedAt: r.finished_at,
      status: r.status as Run['status'], clientsChecked: r.clients_checked, clientsFailed: r.clients_failed, trigger: r.trigger,
    }));
    return render(c, 'Check history', <HistoryPage runs={runs} />, { current: '/watcher' });
  });

  app.get('/watcher/runs/:id', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const run = await store.getRun(c.req.param('id'));
    if (!run || run.agencyId !== MAIN_AGENCY_ID) return c.notFound();
    return render(c, `Check for ${run.checkDate}`,
      <div class="stack">
        <div class="strip"><span><a href="/watcher/history">History</a></span><span>Check for {run.checkDate}</span></div>
        <h1>Check for {run.checkDate}</h1>
        <DigestView digest={await digestForRun(store, run, false)} sparks={await loadSparks(store, run, await currency())} />
      </div>, { current: '/watcher' });
  });

  // ---------- Acknowledge and snooze (any signed-in user) ----------
  const recordActor = (id: string, by: string) => db.query(`UPDATE alerts SET acknowledged_by = $1 WHERE id = $2`, [by, id]);

  app.post('/alerts/:id/ack', async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/login', 303);
    const id = c.req.param('id');
    const r = await acknowledge(store, id);
    if (r.ok) await recordActor(id, `user:${user.email}`);
    return c.redirect(back(c, '/watcher'), 303);
  });

  app.post('/alerts/:id/snooze', async (c) => {
    const user = c.get('user');
    if (!user) return c.redirect('/login', 303);
    const id = c.req.param('id');
    const days = Number(field(await c.req.parseBody(), 'days'));
    const r = await snooze(store, id, [1, 3, 7].includes(days) ? days : 1);
    if (r.ok) await recordActor(id, `user:${user.email}`);
    return c.redirect(back(c, '/watcher'), 303);
  });

  // ---------- Slack buttons (signed by Slack, no session) ----------
  app.post('/slack/actions', async (c) => {
    const raw = await c.req.text();
    const secret = (await vault().get(KEYS.slackSigningSecret)) ?? '';
    const ok = verifySlackSignature(secret, c.req.header('x-slack-request-timestamp'), raw,
      c.req.header('x-slack-signature'), Math.floor(now().getTime() / 1000));
    if (!ok) {
      if (secret) await recordTest(db, 'slack', { ok: false, code: 'slack_bad_signing_secret', message: 'A Slack button click couldn’t be verified.', fix: 'Copy the Signing Secret again from Basic Information (step 4).' }, now());
      return c.json({ error: 'invalid signature' }, 401);
    }
    const action = parseSlackAction(new URLSearchParams(raw).get('payload') ?? '');
    if (!action) return c.body(null, 200);
    let text: string;
    if (action.kind === 'report_approve' || action.kind === 'report_skip') {
      const rdeps = { db, vault: vault(), fetch: ctx.fetch, now, ...(ctx.mail ? { mail: ctx.mail } : {}) };
      const out = action.kind === 'report_approve'
        ? await approveAndSend(rdeps, action.reportId, action.user)
        : await skipReport(rdeps, action.reportId, action.user);
      text = out.message;
    } else if (action.kind === 'onboarding_continue' || action.kind === 'onboarding_cancel') {
      const odeps = { db, vault: vault(), fetch: ctx.fetch, now, ...(ctx.mail ? { mail: ctx.mail } : {}) };
      const o = action.kind === 'onboarding_continue'
        ? await confirmDuplicate(odeps, action.onboardingId)
        : await cancelOnboarding(odeps, action.onboardingId);
      text = !o ? 'This onboarding no longer exists.'
        : o.status === 'cancelled' ? `Onboarding for ${o.payload.clientName} cancelled. Nothing was created.`
          : `Onboarding for ${o.payload.clientName}: ${o.status === 'done' ? 'done' : 'needs attention, open it in the app'}.`;
    } else {
      const r = action.kind === 'ack' ? await acknowledge(store, action.alertId) : await snooze(store, action.alertId, action.days);
      if (r.ok) await recordActor(action.alertId, action.user);
      text = !r.ok ? r.reason
        : action.kind === 'ack' ? `Alert ${action.alertId} acknowledged. It stays hidden while it keeps firing.`
          : `Alert ${action.alertId} snoozed through ${r.alert.snoozedUntil}.`;
    }
    if (action.responseUrl?.startsWith('https://hooks.slack.com/')) {
      ctx.fetch(action.responseUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, text }),
      }).catch(() => {});
    }
    return c.body(null, 200);
  });

  // ---------- Clients ----------
  const clientRows = async (): Promise<ClientRowView[]> => {
    const clients = await listLiveClients(db);
    const meta = await getConnection(db, 'meta_ads');
    const accounts = (meta?.status === 'ok' ? (meta.details.accounts as MetaAdAccount[] | undefined) : undefined) ?? [];
    const known = new Set(clients.map((cl) => cl.id));
    const pending = accounts.filter((a) => !known.has(`meta:${a.id}`)).map((a) => ({ client: null, pending: { id: `meta:${a.id}`, name: a.name } }));
    return [...clients.map((cl) => ({ client: cl })), ...pending];
  };
  const actionTypes = async () => ((await getConnection(db, 'meta_ads'))?.details.actionTypes as string[] | undefined) ?? [];

  app.get('/clients', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    return render(c, 'Clients', <ClientsPage rows={await clientRows()} currency={await currency()} actionTypes={await actionTypes()} />, { current: '/clients' });
  });

  app.post('/clients', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const body = await c.req.parseBody();
    const rows = await clientRows();
    const meta = await getConnection(db, 'meta_ads');
    const accounts = (meta?.details.accounts as MetaAdAccount[] | undefined) ?? [];
    for (const r of rows) {
      const id = r.client?.id ?? r.pending!.id;
      const watched = field(body, `watch:${id}`) === '1';
      const budgetRaw = field(body, `budget:${id}`).replace(/[\s,$€£]/g, '');
      const budget = budgetRaw === '' ? 0 : Number(budgetRaw);
      if (!Number.isFinite(budget) || budget < 0) {
        return render(c, 'Clients', <ClientsPage rows={rows} currency={await currency()} actionTypes={await actionTypes()} error={`Enter the monthly budget for ${r.client?.name ?? r.pending!.name} as a number, like 9000.`} />, { status: 400, current: '/clients' });
      }
      if (!r.client) {
        if (!watched) continue;
        const acc = accounts.find((a) => `meta:${a.id}` === id);
        await upsertDiscoveredClient(db, { id, name: r.pending!.name, source: META_SOURCE, externalAccountId: acc?.id ?? id.slice(5), watched: true });
      }
      const conv = field(body, `conv:${id}`);
      await updateClientSettings(db, id, {
        watched, monthlyBudgetCents: Math.round(budget * 100),
        ...((r.client?.source ?? META_SOURCE) === META_SOURCE ? { conversionAction: conv } : {}),
      });
    }
    await ensureDefaultRules(db);
    return render(c, 'Clients', <ClientsPage rows={await clientRows()} currency={await currency()} actionTypes={await actionTypes()} saved />, { current: '/clients' });
  });

  app.get('/clients/:id', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const client = await getLiveClient(db, c.req.param('id'));
    if (!client) return c.notFound();
    await ensureDefaultRules(db);
    return render(c, client.name, <ClientRulesPage client={client} rules={await listAgencyRules(db)} currency={await currency()} errors={{}} />, { current: '/clients' });
  });

  app.post('/clients/:id', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const client = await getLiveClient(db, c.req.param('id'));
    if (!client) return c.notFound();
    const body = await c.req.parseBody();
    const values = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, typeof v === 'string' ? v : '']));
    const errors: Record<string, string> = {};
    for (const form of RULE_FORMS) {
      const mode = values[`${form.type}:mode`] ?? 'agency';
      if (mode === 'agency') {
        await saveClientRule(db, client.id, form.type, null);
        continue;
      }
      const parsed = parseRuleForm(form, prefixed(values, `${form.type}:`));
      if (!parsed.ok) errors[form.type] = parsed.error;
      else await saveClientRule(db, client.id, form.type, { params: parsed.params, active: mode === 'own' });
    }
    return render(c, client.name,
      <ClientRulesPage client={client} rules={await listAgencyRules(db)} currency={await currency()} errors={errors} saved />,
      { current: '/clients', status: Object.keys(errors).length ? 400 : 200 });
  });

  // ---------- Rules ----------
  app.get('/rules', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    await ensureDefaultRules(db);
    return render(c, 'Rules', <RulesPage rules={await listAgencyRules(db)} currency={await currency()} errors={{}} />, { current: '/watcher' });
  });

  app.post('/rules', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const body = await c.req.parseBody();
    const values = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, typeof v === 'string' ? v : '']));
    const errors: Record<string, string> = {};
    for (const form of RULE_FORMS) {
      const parsed = parseRuleForm(form, prefixed(values, `${form.type}:`));
      if (!parsed.ok) errors[form.type] = parsed.error;
      else await saveAgencyRule(db, form.type as RuleType, parsed.params, values[`${form.type}:active`] === '1');
    }
    return render(c, 'Rules', <RulesPage rules={await listAgencyRules(db)} currency={await currency()} errors={errors} saved />,
      { current: '/watcher', status: Object.keys(errors).length ? 400 : 200 });
  });

  // ---------- Google Ads ----------
  const ingestKey = async (): Promise<string> => {
    const existing = await vault().get(KEYS.ingest);
    if (existing) return existing;
    const key = randomBytes(24).toString('base64url');
    await vault().set(KEYS.ingest, key);
    return key;
  };

  const gadsStatus = async (): Promise<TestResult> => {
    const r = await getConnection(db, 'google_ads_script');
    return googleAdsStatus(r?.lastSyncAt ?? null, (r?.details.lastDataTo as string | undefined) ?? null, await today(), r?.summary ?? null);
  };

  app.get('/setup/google-ads', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    return render(c, 'Connect Google Ads',
      <GoogleAdsStepPage script={googleAdsScript(ctx.origin(c), await ingestKey())} status={await gadsStatus()} />, { current: '/setup' });
  });

  app.post('/ingest/google-ads', async (c) => {
    const expected = await vault().get(KEYS.ingest);
    if (!checkIngestKey(c.req.header(INGEST_HEADER), expected ?? '')) {
      if (expected) await recordTest(db, 'google_ads_script', { ok: false, code: 'gads_bad_secret', message: 'Google Ads sent data with the wrong key.', fix: "Click Copy script again and replace the script. It contains this app's current key." }, now());
      return c.json({ ok: false, error: 'gads_bad_secret' }, 401);
    }
    let parsed: unknown;
    try {
      parsed = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Body is not JSON' }, 400);
    }
    const accounts = parseIngest(parsed);
    if (typeof accounts === 'string') return c.json({ ok: false, error: accounts }, 400);
    if (!(await getMainAgency(db))) return c.json({ ok: false, error: 'Finish setting up the app first, then run the script again.' }, 409);
    const result = await applyIngest(db, accounts);
    if (!result.ok) return c.json(result, result.status as 400);
    const lastDataTo = accounts.map((a) => a.to).sort().pop()!;
    await recordTest(db, 'google_ads_script', { ok: true, summary: result.summary }, now());
    await updateDetails(db, 'google_ads_script', { lastDataTo });
    await db.query(`UPDATE connections SET last_sync_at = $1 WHERE id = 'google_ads_script'`, [now().toISOString()]);
    return c.json({ ok: true, accounts: result.accounts, rows: result.rows });
  });

  // ---------- CSV ----------
  const lastCsv = async () => (await getConnection(db, 'csv'))?.summary ?? null;
  const savedMapping = async (): Promise<CsvMapping | null> => {
    const raw = await vault().get(KEYS.csvMapping);
    return raw ? (JSON.parse(raw) as CsvMapping) : null;
  };
  const finishCsv = async (c: Context<Env>, text: string, mapping: CsvMapping) => {
    const result = await importCsv(db, text, mapping);
    if (result.ok && 'rows' in result) {
      await vault().set(KEYS.csvMapping, JSON.stringify(mapping));
      await recordTest(db, 'csv', { ok: true, summary: result.summary }, now());
      await db.query(`UPDATE connections SET last_sync_at = $1 WHERE id = 'csv'`, [now().toISOString()]);
      return render(c, 'Upload a CSV', <CsvStepPage result={{ ok: true, summary: `${result.summary} Tick the clients to watch on the Clients page.` }} />, { current: '/setup' });
    }
    const headers = parseCsv(text)[0] ?? [];
    return render(c, 'Upload a CSV', <CsvStepPage result={result as TestResult} headers={headers} mapping={mapping} csvText={text} />, { current: '/setup', status: 400 });
  };

  app.get('/setup/csv', async (c) => (await requireOwner(c)) ?? render(c, 'Upload a CSV', <CsvStepPage lastSummary={await lastCsv()} />, { current: '/setup' }));

  app.post('/setup/csv', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const file = (await c.req.parseBody()).file;
    if (!(file instanceof File) || file.size === 0) {
      return render(c, 'Upload a CSV', <CsvStepPage result={{ ok: false, code: 'csv_empty', message: 'Choose a file first.', fix: 'Click the file box, pick your CSV export, then Upload.' }} />, { current: '/setup', status: 400 });
    }
    if (file.size > MAX_CSV_BYTES) {
      return render(c, 'Upload a CSV', <CsvStepPage result={{ ok: false, code: 'csv_empty', message: 'This file is larger than 5 MB.', fix: 'Export fewer days (the last 35 are enough), then upload again.' }} />, { current: '/setup', status: 400 });
    }
    const text = await file.text();
    const headers = parseCsv(text)[0] ?? [];
    const saved = await savedMapping();
    if (saved && sameHeaders(saved, headers)) return finishCsv(c, text, saved);
    return render(c, 'Upload a CSV', <CsvStepPage headers={headers} mapping={guessMapping(headers)} csvText={text} />, { current: '/setup' });
  });

  app.post('/setup/csv/import', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const body = await c.req.parseBody();
    const mapping = Object.fromEntries(CSV_FIELDS.map((f) => [f, field(body, `map:${f}`)])) as CsvMapping;
    return finishCsv(c, field(body, 'csv'), mapping);
  });
}

function prefixed(values: Record<string, string>, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
  return out;
}

export { formFor };
