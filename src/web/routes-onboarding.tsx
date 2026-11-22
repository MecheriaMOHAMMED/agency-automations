// Routes for onboarding: the intake form, status with Retry, templates, settings, the Tally webhook,
// and the Drive and ClickUp setup steps.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { getConnection, recordTest, updateDetails } from '../connections/store.js';
import { safeTest, type FetchLike, type TestResult } from '../connections/types.js';
import { parseServiceAccount } from '../connectors/ga4.js';
import { localTime } from '../domain/localtime.js';
import { parseTally, type TallyBody } from '../onboarding/intake.js';
import {
  cancelOnboarding, confirmDuplicate, getOnboarding, KEYS, listOnboardings, retryOnboarding, startOnboarding, updateContactEmail,
  type IntakeInput,
} from '../onboarding/run.js';
import { deleteTemplate, listTemplates, parseTemplateText, saveTemplate } from '../onboarding/templates.js';
import { testClickUp, type ClickUpSpace } from '../outputs/clickup.js';
import { driveIdFromLink, driveSession, testDrive } from '../outputs/drive.js';
import type { TransportFactory } from '../outputs/email.js';
import { smtpConfig } from '../reporting/run.js';
import type { Db } from '../store/db.js';
import { getMainAgency } from './agency.js';
import { listUsers, type User } from './auth.js';
import {
  ClickUpStepPage, DriveStepPage, IntakePage, OnboardingListPage, OnboardingPage, OnboardingSettingsPage, TemplatesPage,
} from './onboarding-pages.js';
import { createVault } from './vault.js';

type Env = { Variables: { user: User | null; theme: 'system' | 'light' | 'dark' } };
type Render = (c: Context<Env>, title: string, body: Child, opts?: { status?: number; current?: string; narrow?: boolean }) => Response | Promise<Response>;

export interface OnboardingRouteContext {
  db: Db;
  appSecret: string;
  now: () => Date;
  fetch: FetchLike;
  render: Render;
  requireOwner: (c: Context<Env>) => Promise<Response | null>;
  field: (body: Record<string, unknown>, name: string) => string;
  origin: (c: Context<Env>) => string;
  mail?: TransportFactory;
  sleep?: (ms: number) => Promise<void>;
}

export function registerOnboardingRoutes(app: Hono<Env>, ctx: OnboardingRouteContext): void {
  const { db, now, render, requireOwner, field } = ctx;
  const vault = () => createVault(db, ctx.appSecret, now);
  const deps = () => ({ db, vault: vault(), fetch: ctx.fetch, now, ...(ctx.mail ? { mail: ctx.mail } : {}), ...(ctx.sleep ? { sleep: ctx.sleep } : {}) });
  const signedIn = (c: Context<Env>) => (c.get('user') ? null : c.redirect('/login', 303));

  // ---------- Setup: Drive ----------
  const drivePage = async (c: Context<Env>, result?: TestResult | null, status = 200) => {
    const google = await getConnection(db, 'google');
    return render(c, 'Connect Google Drive', <DriveStepPage record={await getConnection(db, 'drive')} googleReady={google?.status === 'ok'}
      clientEmail={(google?.details.clientEmail as string | undefined) ?? null} result={result} />, { current: '/setup', status });
  };
  app.get('/setup/drive', async (c) => (await requireOwner(c)) ?? drivePage(c));
  app.post('/setup/drive', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const driveId = driveIdFromLink(field(await c.req.parseBody(), 'link'));
    if (!driveId) return drivePage(c, { ok: false, code: 'drive_not_shared_drive', message: "That doesn't look like a Drive link.", fix: 'Open the Shared drive in your browser and copy the whole address from the address bar.' }, 400);
    const sa = parseServiceAccount((await vault().get(KEYS.googleKey)) ?? '');
    if (!('client_email' in sa)) return drivePage(c, { ok: false, code: 'google_bad_key_file', message: 'Google is not connected yet.', fix: 'Open Setup, then Google, and upload the key file first.' }, 400);
    const { result, raw } = await safeTest('testing Google Drive', async () => {
      const s = await driveSession(sa, Math.floor(now().getTime() / 1000), ctx.fetch);
      return 'token' in s ? testDrive(s, driveId) : s;
    });
    if (raw) console.error(`[connections] Drive test failed: ${raw}`);
    await recordTest(db, 'drive', result, now());
    if (result.ok) await updateDetails(db, 'drive', { driveId });
    return drivePage(c, result, result.ok ? 200 : 400);
  });

  // ---------- Setup: ClickUp ----------
  const clickupPage = async (c: Context<Env>, opts: { result?: TestResult | null; spaces?: ClickUpSpace[]; status?: number } = {}) => {
    const rec = await getConnection(db, 'clickup');
    const spaces = opts.spaces ?? ((rec?.details.spaces as ClickUpSpace[] | undefined) ?? []);
    return render(c, 'Connect ClickUp', <ClickUpStepPage record={rec} tokenHint={await vault().hint(KEYS.clickupToken)} spaces={spaces} result={opts.result} />, { current: '/setup', status: opts.status ?? 200 });
  };
  app.get('/setup/clickup', async (c) => (await requireOwner(c)) ?? clickupPage(c));
  app.post('/setup/clickup', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const b = await c.req.parseBody();
    const typed = field(b, 'token').trim();
    const space = field(b, 'space');
    if (space && !typed) {
      const [teamId, spaceId] = space.split(':');
      const spaces = ((await getConnection(db, 'clickup'))?.details.spaces as ClickUpSpace[] | undefined) ?? [];
      const chosen = spaces.find((s) => s.id === spaceId && s.teamId === teamId);
      if (!chosen) return clickupPage(c, { result: { ok: false, code: 'clickup_no_space', message: 'Pick a Space from the list.', fix: 'Choose where new client lists go, then Save.' }, status: 400 });
      await updateDetails(db, 'clickup', { teamId, spaceId, spaceName: chosen.name });
      await recordTest(db, 'clickup', { ok: true, summary: `New client lists go in the "${chosen.name}" Space.` }, now());
      return clickupPage(c);
    }
    const token = typed || (await vault().get(KEYS.clickupToken)) || '';
    const { result, raw } = await safeTest('testing ClickUp', () => testClickUp(token, ctx.fetch));
    if (raw) console.error(`[connections] ClickUp test failed: ${raw}`);
    if (!result.ok) {
      await recordTest(db, 'clickup', result, now());
      return clickupPage(c, { result, status: 400 });
    }
    if (typed) await vault().set(KEYS.clickupToken, typed);
    const spaces = result.details!.spaces as ClickUpSpace[];
    await updateDetails(db, 'clickup', { spaces });
    await recordTest(db, 'clickup', { ok: true, summary: `${result.summary} Pick the Space for client lists.` }, now());
    return clickupPage(c, { result: { ok: true, summary: `${result.summary} Now pick the Space for client lists.` }, spaces });
  });

  // ---------- Onboarding ----------
  app.get('/onboarding', async (c) => signedIn(c) ?? render(c, 'Onboarding',
    <OnboardingListPage items={await listOnboardings(db)} isOwner={c.get('user')!.role === 'owner'} />, { current: '/onboarding' }));

  const ready = async (): Promise<string[]> => {
    const out: string[] = [];
    if ((await getConnection(db, 'drive'))?.status === 'ok') out.push('a Drive folder');
    if ((await getConnection(db, 'clickup'))?.details.spaceId) out.push('a ClickUp list');
    if ((await getConnection(db, 'slack'))?.status === 'ok') out.push('a Slack channel');
    if (await smtpConfig(vault())) out.push('the welcome email');
    return out;
  };
  const today = async () => localTime(now(), (await getMainAgency(db))?.timezone ?? 'UTC').date;
  const intakePage = async (c: Context<Env>, values: Partial<IntakeInput>, problems: Record<string, string>, status = 200) =>
    render(c, 'New client', <IntakePage services={(await listTemplates(db)).map((t) => t.service)} team={await listUsers(db)}
      values={{ accountManagerEmail: c.get('user')!.email, ...values }} problems={problems} today={await today()} ready={await ready()} />, { current: '/onboarding', status });

  app.get('/onboarding/new', async (c) => signedIn(c) ?? intakePage(c, {}, {}));
  app.post('/onboarding/new', async (c) => {
    const s = signedIn(c);
    if (s) return s;
    const b = await c.req.parseBody({ all: true });
    const one = (k: string) => (Array.isArray(b[k]) ? String((b[k] as unknown[])[0] ?? '') : field(b, k));
    const input: IntakeInput = {
      clientName: one('clientName'), contactName: one('contactName'), contactEmail: one('contactEmail'),
      services: ([] as unknown[]).concat(b.services ?? []).map(String),
      accountManagerEmail: one('accountManagerEmail'),
      teamEmails: one('teamEmails').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean),
      startDate: one('startDate'), notes: one('notes'),
    };
    const result = await startOnboarding(deps(), input, { by: `user:${c.get('user')!.email}` });
    if (!result.ok) return intakePage(c, input, result.problems, 400);
    return c.redirect(`/onboarding/${result.onboarding.id}`, 303);
  });

  const onbPage = async (c: Context<Env>, id: string, message?: string | null, ok?: boolean, status = 200) => {
    const o = await getOnboarding(db, id);
    if (!o) return c.notFound();
    return render(c, o.payload.clientName, <OnboardingPage o={o} message={message} ok={ok} />, { current: '/onboarding', status });
  };
  app.get('/onboarding/templates', async (c) => (await requireOwner(c)) ?? render(c, 'Onboarding templates', <TemplatesPage templates={await listTemplates(db)} />, { current: '/onboarding' }));
  app.post('/onboarding/templates', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const b = await c.req.parseBody();
    if (field(b, 'delete') === '1') {
      await deleteTemplate(db, field(b, 'service'));
      return render(c, 'Onboarding templates', <TemplatesPage templates={await listTemplates(db)} saved />, { current: '/onboarding' });
    }
    const t = parseTemplateText(field(b, 'service'), field(b, 'folders'), field(b, 'tasks'), field(b, 'checklist'));
    if (typeof t === 'string') return render(c, 'Onboarding templates', <TemplatesPage templates={await listTemplates(db)} error={t} />, { current: '/onboarding', status: 400 });
    await saveTemplate(db, t);
    return render(c, 'Onboarding templates', <TemplatesPage templates={await listTemplates(db)} saved />, { current: '/onboarding' });
  });

  const webhookSecret = async (rotate = false): Promise<string> => {
    const existing = await vault().get(KEYS.intakeSecret);
    if (existing && !rotate) return existing;
    const fresh = randomBytes(18).toString('base64url');
    await vault().set(KEYS.intakeSecret, fresh);
    return fresh;
  };
  const settingsPage = async (c: Context<Env>, opts: { saved?: boolean; error?: string | null; status?: number } = {}) => {
    const kickoff = (await db.query<{ kickoff_url: string | null }>(`SELECT kickoff_url FROM agency WHERE id = 'main'`))[0]?.kickoff_url ?? null;
    return render(c, 'Onboarding settings', <OnboardingSettingsPage kickoffUrl={kickoff} webhookUrl={`${ctx.origin(c)}/hooks/intake/${await webhookSecret()}`} saved={opts.saved} error={opts.error} />, { current: '/onboarding', status: opts.status ?? 200 });
  };
  app.get('/onboarding/settings', async (c) => (await requireOwner(c)) ?? settingsPage(c));
  app.post('/onboarding/settings', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const url = field(await c.req.parseBody(), 'kickoffUrl').trim();
    if (url && !/^https:\/\/\S+$/.test(url)) return settingsPage(c, { error: 'Use a full link starting with https://', status: 400 });
    await db.query(`UPDATE agency SET kickoff_url = $1 WHERE id = 'main'`, [url || null]);
    return settingsPage(c, { saved: true });
  });
  app.post('/onboarding/settings/new-webhook', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    await webhookSecret(true);
    return settingsPage(c, { saved: true });
  });

  app.get('/onboarding/:id', async (c) => signedIn(c) ?? onbPage(c, c.req.param('id')));
  app.post('/onboarding/:id/continue', async (c) => {
    const s = signedIn(c);
    if (s) return s;
    await confirmDuplicate(deps(), c.req.param('id'));
    return onbPage(c, c.req.param('id'));
  });
  app.post('/onboarding/:id/cancel', async (c) => {
    const s = signedIn(c);
    if (s) return s;
    await cancelOnboarding(deps(), c.req.param('id'));
    return onbPage(c, c.req.param('id'), 'Cancelled. Nothing was created.', true);
  });
  app.post('/onboarding/:id/retry', async (c) => {
    const s = signedIn(c);
    if (s) return s;
    const o = await retryOnboarding(deps(), c.req.param('id'));
    return onbPage(c, c.req.param('id'), o?.status === 'done' ? 'Done. Every step is finished.' : 'Retried. Some steps still need attention.', o?.status === 'done');
  });
  app.post('/onboarding/:id/email', async (c) => {
    const s = signedIn(c);
    if (s) return s;
    const problem = await updateContactEmail(deps(), c.req.param('id'), field(await c.req.parseBody(), 'email'));
    if (problem) return onbPage(c, c.req.param('id'), problem, false, 400);
    const o = await retryOnboarding(deps(), c.req.param('id'));
    return onbPage(c, c.req.param('id'), o?.status === 'done' ? 'Welcome email sent.' : 'Saved. The welcome email still could not be sent.', o?.status === 'done');
  });

  // ---------- Tally webhook (secret in the URL, no session) ----------
  app.post('/hooks/intake/:secret', async (c) => {
    const expected = await vault().get(KEYS.intakeSecret);
    const given = Buffer.from(c.req.param('secret'));
    if (!expected || given.length !== Buffer.from(expected).length || !timingSafeEqual(given, Buffer.from(expected))) {
      return c.json({ ok: false, error: 'Unknown address' }, 404);
    }
    let body: TallyBody;
    try {
      body = (await c.req.json()) as TallyBody;
    } catch {
      return c.json({ ok: false, error: 'Body is not JSON' }, 400);
    }
    const { input, eventId } = parseTally(body, await listUsers(db));
    const result = await startOnboarding(deps(), input, { by: 'tally', ...(eventId ? { sourceEventId: eventId } : {}) });
    if (!result.ok) return c.json({ ok: false, problems: result.problems }, 400);
    return c.json({ ok: true, id: result.onboarding.id, status: result.onboarding.status, existing: !!result.existing });
  });
}
