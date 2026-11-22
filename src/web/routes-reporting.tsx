// Routes for client reporting, the email / AI / Google setup steps, and Settings.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { getConnection } from '../connections/store.js';
import type { FetchLike, TestResult } from '../connections/types.js';
import { parseServiceAccount, testGa4Property } from '../connectors/ga4.js';
import { subDays } from '../domain/dates.js';
import { localTime } from '../domain/localtime.js';
import type { TransportFactory } from '../outputs/email.js';
import { removeAi, setupAi, setupEmail, setupGoogle } from '../reporting/connections.js';
import {
  approveAndSend, editReport, generateReport, getReport, getReportConfig, KEYS, KPI_CHOICES, listReports, periodsFor,
  retryFailed, saveReportConfig, skipReport, smtpConfig, type ReportConfig,
} from '../reporting/run.js';
import type { Tone } from '../reporting/draft.js';
import type { Db } from '../store/db.js';
import { getLiveClient, listLiveClients } from '../store/live.js';
import { CURRENCIES, getMainAgency, saveMainAgency, timezones } from './agency.js';
import type { User } from './auth.js';
import {
  AiStepPage, EmailStepPage, GoogleStepPage, printHtml, ReportConfigPage, ReportPage, ReportsPage, SettingsPage,
} from './reporting-pages.js';
import { createVault } from './vault.js';

type Env = { Variables: { user: User | null; theme: 'system' | 'light' | 'dark' } };
type Render = (c: Context<Env>, title: string, body: Child, opts?: { status?: number; current?: string; narrow?: boolean }) => Response | Promise<Response>;

export interface ReportingRouteContext {
  db: Db;
  appSecret: string;
  now: () => Date;
  fetch: FetchLike;
  render: Render;
  requireOwner: (c: Context<Env>) => Promise<Response | null>;
  field: (body: Record<string, unknown>, name: string) => string;
  mail?: TransportFactory;
}

const MAX_KEY_BYTES = 64 * 1024;

export function registerReportingRoutes(app: Hono<Env>, ctx: ReportingRouteContext): void {
  const { db, now, render, requireOwner, field } = ctx;
  const vault = () => createVault(db, ctx.appSecret, now);
  const deps = () => ({ db, vault: vault(), fetch: ctx.fetch, now, ...(ctx.mail ? { mail: ctx.mail } : {}) });
  const who = (c: Context<Env>) => `user:${c.get('user')!.email}`;

  // ---------- Setup: email ----------
  const emailPage = async (c: Context<Env>, result?: TestResult | null, status = 200) => {
    const raw = await vault().get(KEYS.smtpConfig);
    const agency = await getMainAgency(db);
    return render(c, 'Connect email', <EmailStepPage record={await getConnection(db, 'smtp')} config={raw ? JSON.parse(raw) : null}
      passwordHint={await vault().hint(KEYS.smtpPassword)} result={result} agencyName={agency?.name ?? ''} />, { current: '/setup', status });
  };
  app.get('/setup/email', async (c) => (await requireOwner(c)) ?? emailPage(c));
  app.post('/setup/email', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const b = await c.req.parseBody();
    const result = await setupEmail(deps(), {
      preset: field(b, 'preset'), host: field(b, 'host'), port: field(b, 'port'), user: field(b, 'user'),
      password: field(b, 'password'), fromName: field(b, 'fromName'),
    });
    return emailPage(c, result, result.ok ? 200 : 400);
  });

  // ---------- Setup: AI ----------
  const aiPage = async (c: Context<Env>, result?: TestResult | null, status = 200) => {
    const raw = await vault().get(KEYS.aiConfig);
    return render(c, 'Connect an AI provider', <AiStepPage record={await getConnection(db, 'ai')} config={raw ? JSON.parse(raw) : null}
      keyHint={await vault().hint(KEYS.aiKey)} result={result} />, { current: '/setup', status });
  };
  app.get('/setup/ai', async (c) => (await requireOwner(c)) ?? aiPage(c));
  app.post('/setup/ai', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const b = await c.req.parseBody();
    if (field(b, 'remove') === '1') {
      await removeAi(deps());
      return aiPage(c, { ok: true, summary: 'AI is off. Reports will show numbers only.' });
    }
    const result = await setupAi(deps(), { provider: field(b, 'provider'), baseUrl: field(b, 'baseUrl'), model: field(b, 'model'), apiKey: field(b, 'apiKey') });
    return aiPage(c, result, result.ok ? 200 : 400);
  });

  // ---------- Setup: Google ----------
  const googlePage = async (c: Context<Env>, result?: TestResult | null, status = 200) => {
    const rec = await getConnection(db, 'google');
    return render(c, 'Connect Google', <GoogleStepPage record={rec} clientEmail={(rec?.details.clientEmail as string | undefined) ?? null} result={result} />, { current: '/setup', status });
  };
  app.get('/setup/google', async (c) => (await requireOwner(c)) ?? googlePage(c));
  app.post('/setup/google', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const file = (await c.req.parseBody()).file;
    const text = file instanceof File && file.size > 0 && file.size < MAX_KEY_BYTES ? await file.text() : '';
    const result = await setupGoogle(deps(), text);
    return googlePage(c, result, result.ok ? 200 : 400);
  });

  // ---------- Reports ----------
  const today = async () => localTime(now(), (await getMainAgency(db))?.timezone ?? 'UTC').date;

  const reportsPage = async (c: Context<Env>, message?: string | null) => {
    const clients = await listLiveClients(db);
    const rows = [];
    for (const client of clients) rows.push({ client, config: await getReportConfig(db, client.id) });
    return render(c, 'Client reports', <ReportsPage clients={rows} reports={await listReports(db)} isOwner={c.get('user')!.role === 'owner'}
      message={message} emailReady={!!(await smtpConfig(vault()))} />, { current: '/reporting' });
  };

  app.get('/reporting', async (c) => (c.get('user') ? reportsPage(c) : c.redirect('/login', 303)));

  const configPage = async (c: Context<Env>, client: NonNullable<Awaited<ReturnType<typeof getLiveClient>>>, opts: { config?: ReportConfig; error?: string | null; saved?: boolean; ga4Result?: TestResult | null; status?: number } = {}) => {
    const ga4 = (await db.query<{ ga4_property_id: string | null }>(`SELECT ga4_property_id FROM clients WHERE id = $1`, [client.id]))[0]?.ga4_property_id ?? null;
    return render(c, `Report settings · ${client.name}`, <ReportConfigPage client={client} config={opts.config ?? await getReportConfig(db, client.id)}
      ga4PropertyId={ga4} error={opts.error} saved={opts.saved} ga4Result={opts.ga4Result} />, { current: '/reporting', status: opts.status ?? 200 });
  };

  app.get('/reporting/clients/:id', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const client = await getLiveClient(db, c.req.param('id'));
    return client ? configPage(c, client) : c.notFound();
  });

  app.post('/reporting/clients/:id', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const client = await getLiveClient(db, c.req.param('id'));
    if (!client) return c.notFound();
    const b = await c.req.parseBody({ all: true });
    const one = (k: string) => (Array.isArray(b[k]) ? String((b[k] as unknown[])[0] ?? '') : field(b, k));
    const kpis = ([] as unknown[]).concat(b.kpis ?? []).map(String).filter((k) => KPI_CHOICES.includes(k));
    const config: ReportConfig = {
      clientId: client.id,
      cadence: one('cadence') === 'monthly' ? 'monthly' : 'weekly',
      sendDay: Number(one('sendDay')) || 1,
      sendTime: one('sendTime') || '08:00',
      recipients: one('recipients').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean),
      tone: (['plain', 'friendly', 'formal'].includes(one('tone')) ? one('tone') : 'plain') as Tone,
      kpis,
      active: one('active') === '1',
    };
    const error = await saveReportConfig(db, config);
    const ga4 = one('ga4PropertyId').trim().replace(/^properties\//, '');
    await db.query(`UPDATE clients SET ga4_property_id = $1 WHERE id = $2`, [ga4 || null, client.id]);
    let ga4Result: TestResult | null = null;
    if (one('testGa4') === '1') {
      const key = await vault().get(KEYS.googleKey);
      const sa = key ? parseServiceAccount(key) : null;
      if (!sa || !('client_email' in sa)) {
        ga4Result = { ok: false, code: 'google_bad_key_file', message: 'Google is not connected yet.', fix: 'Open Setup, then Google, and upload the key file first.' };
      } else {
        try {
          ga4Result = await testGa4Property(sa, ga4, subDays(await today(), 1), Math.floor(now().getTime() / 1000), ctx.fetch);
        } catch {
          ga4Result = { ok: false, code: 'unknown', message: 'Something went wrong while testing Google Analytics. Nothing was changed.', fix: 'Try again in a minute.' };
        }
      }
    }
    return configPage(c, client, { config, error, saved: !error, ga4Result, status: error ? 400 : 200 });
  });

  app.post('/reporting/clients/:id/draft', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const client = await getLiveClient(db, c.req.param('id'));
    if (!client) return c.notFound();
    const config = await getReportConfig(db, client.id);
    const { period, previous } = periodsFor(config.cadence, await today());
    const g = await generateReport(deps(), client.id, period, previous);
    return c.redirect(`/reports/${g.report.id}${g.created ? '' : '?existing=1'}`, 303);
  });

  const reportPage = async (c: Context<Env>, id: string, message?: string | null, ok?: boolean, status = 200) => {
    const r = await getReport(db, id);
    if (!r) return c.notFound();
    return render(c, `${r.clientName} report`, <ReportPage report={r} message={message} messageOk={ok} canAct />, { current: '/reporting', status });
  };

  app.get('/reports/:id', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const existing = c.req.query('existing') === '1';
    return reportPage(c, c.req.param('id'), existing ? 'This period already has a report. Here it is.' : null, true);
  });

  app.post('/reports/:id/edit', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const out = await editReport(deps(), c.req.param('id'), field(await c.req.parseBody(), 'text'), who(c));
    return reportPage(c, c.req.param('id'), out.message, out.ok && !out.message.includes("don't match"), out.ok ? 200 : 400);
  });

  app.post('/reports/:id/approve', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const out = await approveAndSend(deps(), c.req.param('id'), who(c));
    return reportPage(c, c.req.param('id'), out.message, out.ok, out.ok ? 200 : 400);
  });

  app.post('/reports/:id/skip', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const out = await skipReport(deps(), c.req.param('id'), who(c));
    return reportPage(c, c.req.param('id'), out.message, out.ok);
  });

  app.post('/reports/:id/retry', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const out = await retryFailed(deps(), c.req.param('id'), who(c));
    return reportPage(c, c.req.param('id'), out.message, out.ok, out.ok ? 200 : 400);
  });

  app.get('/reports/:id/print', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const r = await getReport(db, c.req.param('id'));
    if (!r) return c.notFound();
    return c.html(printHtml(r, (await getMainAgency(db))?.name ?? ''));
  });

  // ---------- Settings ----------
  const settingsPage = async (c: Context<Env>, message?: string | null, ok?: boolean, status = 200) => {
    const agency = await getMainAgency(db);
    if (!agency) return c.redirect('/setup/agency', 303);
    const contact = (await db.query<{ contact_line_enabled: boolean }>(`SELECT contact_line_enabled FROM agency WHERE id = 'main'`))[0]?.contact_line_enabled ?? true;
    return render(c, 'Settings', <SettingsPage agency={agency} contactLine={contact} timezones={timezones()} currencies={CURRENCIES} message={message} ok={ok} />, { current: '/settings', status });
  };
  app.get('/settings', async (c) => (await requireOwner(c)) ?? settingsPage(c));
  app.post('/settings', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const b = await c.req.parseBody();
    const problem = await saveMainAgency(db, { name: field(b, 'name'), timezone: field(b, 'timezone'), currency: field(b, 'currency'), checkTime: field(b, 'checkTime') });
    if (problem) return settingsPage(c, problem, false, 400);
    await db.query(`UPDATE agency SET contact_line_enabled = $1 WHERE id = 'main'`, [field(b, 'contactLine') === '1']);
    return settingsPage(c, 'Settings saved.', true);
  });
}
