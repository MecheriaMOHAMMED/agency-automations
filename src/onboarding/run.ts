// Onboarding autopilot (docs/specs/03): one intake sets up the Drive folder, ClickUp list, Slack channel
// and welcome email, then tells the account manager. Resume, not restart: a finished step is never
// run again, and steps record progress inside themselves, so a retry never duplicates anything.
import { randomBytes } from 'node:crypto';
import { getConnection } from '../connections/store.js';
import type { FetchLike, TestResult } from '../connections/types.js';
import { parseServiceAccount } from '../connectors/ga4.js';
import { addDays, isValidDate } from '../domain/dates.js';
import { createClientFolders, driveSession } from '../outputs/drive.js';
import { ensureList, ensureTasks } from '../outputs/clickup.js';
import { sendMail, type TransportFactory } from '../outputs/email.js';
import { createChannel, inviteToChannel, postAndPin, userIdByEmail } from '../outputs/slack.js';
import { smtpConfig } from '../reporting/run.js';
import type { Db } from '../store/db.js';
import { MAIN_AGENCY_ID } from '../web/agency.js';
import type { Vault } from '../web/vault.js';
import { channelName, clientSlug, companyDomain } from './slug.js';
import { listTemplates, mergeTemplates, type ServiceTemplate } from './templates.js';

export const STEPS = ['drive', 'board', 'slack', 'email', 'summary'] as const;
export type StepName = (typeof STEPS)[number];
export type StepStatus = 'pending' | 'done' | 'failed' | 'skipped';
export type OnboardingStatus = 'needs_confirmation' | 'running' | 'done' | 'partial' | 'cancelled';

export const KEYS = {
  googleKey: 'google.service_account',
  clickupToken: 'clickup.token',
  slackBotToken: 'slack.bot_token',
  intakeSecret: 'onboarding.intake_secret',
} as const;

export const MAX_ATTEMPTS = 3;

export interface OnboardingDeps {
  db: Db;
  vault: Vault;
  fetch: FetchLike;
  now: () => Date;
  mail?: TransportFactory;
  /** Waits between attempts; tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /** Replaces real step adapters (tests force failures with these). */
  adapters?: Partial<Record<StepName, StepAdapter>>;
}

export interface IntakeInput {
  clientName: string;
  contactName: string;
  contactEmail: string;
  services: string[];
  accountManagerEmail: string;
  teamEmails: string[];
  startDate: string;
  notes: string;
}

export interface Payload extends IntakeInput {
  accountManagerName: string;
  slug: string;
}

export interface StepRecord {
  step: StepName;
  status: StepStatus;
  externalId: string | null;
  externalUrl: string | null;
  detail: string | null;
  error: string | null;
  attempts: number;
  progress: Record<string, unknown>;
}

export interface Onboarding {
  id: string;
  clientId: string | null;
  payload: Payload;
  status: OnboardingStatus;
  duplicateOf: string | null;
  startedAt: string;
  finishedAt: string | null;
  steps: StepRecord[];
}

export type StepOutcome = { externalId: string; externalUrl?: string | null; detail?: string | null };

/** What a step gets to do its work. `steps` shows what earlier steps made (links for the channel). */
export interface StepContext {
  deps: OnboardingDeps;
  onboarding: Onboarding;
  template: ServiceTemplate;
  record: StepRecord;
  saveProgress: (p: Record<string, unknown>) => Promise<void>;
}

export interface StepAdapter {
  /** Null when the step can run; otherwise the plain reason it's skipped (its connection isn't set up). */
  unavailable(ctx: StepContext): Promise<string | null>;
  /** Does the work. Returns a catalogue failure, or throws for anything unexpected (retried). */
  run(ctx: StepContext): Promise<StepOutcome | TestResult>;
}

const isFail = (x: unknown): x is TestResult => typeof x === 'object' && x !== null && 'ok' in x && (x as TestResult).ok === false;
const failText = (r: TestResult) => (r.ok ? '' : `${r.message} ${r.fix}`);

// ---------- Validation and duplicates ----------

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export interface Problems { [field: string]: string }

export async function validateIntake(db: Db, input: IntakeInput, services: string[]): Promise<{ payload: Payload } | { problems: Problems }> {
  const problems: Problems = {};
  if (!input.clientName.trim()) problems.clientName = 'Enter the client name.';
  if (!input.contactName.trim()) problems.contactName = 'Enter the main contact’s name.';
  if (!EMAIL.test(input.contactEmail.trim())) problems.contactEmail = 'Enter the contact’s email, like name@client.com.';
  const unknown = input.services.filter((s) => !services.includes(s));
  if (input.services.length === 0) problems.services = 'Pick at least one service.';
  else if (unknown.length) problems.services = `Unknown service: ${unknown.join(', ')}. Pick from the list.`;
  if (!isValidDate(input.startDate)) problems.startDate = 'Pick the start date.';
  const badTeam = input.teamEmails.find((e) => !EMAIL.test(e));
  if (badTeam) problems.teamEmails = `"${badTeam}" isn't a valid email address.`;
  const am = (await db.query<{ name: string; email: string }>(`SELECT name, email FROM users WHERE email = $1`, [input.accountManagerEmail.trim().toLowerCase()]))[0];
  if (!am) problems.accountManagerEmail = 'Pick the account manager from your team.';
  if (Object.keys(problems).length > 0) return { problems };
  return {
    payload: {
      ...input,
      clientName: input.clientName.trim(), contactName: input.contactName.trim(), contactEmail: input.contactEmail.trim().toLowerCase(),
      accountManagerEmail: am!.email, accountManagerName: am!.name, notes: input.notes.trim(),
      teamEmails: input.teamEmails.map((e) => e.trim().toLowerCase()), slug: clientSlug(input.clientName),
    },
  };
}

/** An existing client with the same slug, or an earlier onboarding with the same company email domain. */
export async function findDuplicate(db: Db, payload: Payload): Promise<string | null> {
  const bySlug = await db.query<{ name: string }>(`SELECT name FROM clients WHERE agency_id = $1 AND slug = $2`, [MAIN_AGENCY_ID, payload.slug]);
  if (bySlug[0]) return bySlug[0].name;
  const domain = companyDomain(payload.contactEmail);
  if (!domain) return null;
  const earlier = await db.query<{ payload: Payload }>(`SELECT payload FROM onboardings WHERE status <> 'cancelled'`);
  const match = earlier.find((o) => companyDomain(o.payload.contactEmail) === domain);
  return match ? match.payload.clientName : null;
}

// ---------- Reading ----------

interface StepRow { step: StepName; status: StepStatus; external_id: string | null; external_url: string | null; detail: string | null; error: string | null; attempts: number; progress: Record<string, unknown> }
interface OnbRow { id: string; client_id: string | null; payload: Payload; status: OnboardingStatus; duplicate_of: string | null; started_at: string; finished_at: string | null }

export async function getOnboarding(db: Db, id: string): Promise<Onboarding | null> {
  const o = (await db.query<OnbRow>(`SELECT * FROM onboardings WHERE id = $1`, [id]))[0];
  if (!o) return null;
  const rows = await db.query<StepRow>(`SELECT * FROM onboarding_steps WHERE onboarding_id = $1`, [id]);
  const steps = STEPS.map((name) => {
    const r = rows.find((x) => x.step === name);
    return {
      step: name, status: r?.status ?? 'pending', externalId: r?.external_id ?? null, externalUrl: r?.external_url ?? null,
      detail: r?.detail ?? null, error: r?.error ?? null, attempts: r?.attempts ?? 0, progress: r?.progress ?? {},
    };
  });
  return { id: o.id, clientId: o.client_id, payload: o.payload, status: o.status, duplicateOf: o.duplicate_of, startedAt: o.started_at, finishedAt: o.finished_at, steps };
}

export async function listOnboardings(db: Db, limit = 30): Promise<Onboarding[]> {
  const ids = await db.query<{ id: string }>(`SELECT id FROM onboardings ORDER BY seq DESC LIMIT $1`, [limit]);
  const out: Onboarding[] = [];
  for (const r of ids) out.push((await getOnboarding(db, r.id))!);
  return out;
}

async function saveStep(db: Db, id: string, r: StepRecord, now: Date): Promise<void> {
  await db.query(
    `INSERT INTO onboarding_steps (onboarding_id, step, status, external_id, external_url, detail, error, attempts, progress, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
     ON CONFLICT (onboarding_id, step) DO UPDATE SET status = EXCLUDED.status, external_id = EXCLUDED.external_id,
       external_url = EXCLUDED.external_url, detail = EXCLUDED.detail, error = EXCLUDED.error, attempts = EXCLUDED.attempts,
       progress = EXCLUDED.progress, updated_at = EXCLUDED.updated_at`,
    [id, r.step, r.status, r.externalId, r.externalUrl, r.detail, r.error, r.attempts, JSON.stringify(r.progress), now.toISOString()],
  );
}

// ---------- Starting ----------

export type StartResult =
  | { ok: false; problems: Problems }
  | { ok: true; onboarding: Onboarding; existing?: boolean };

export async function startOnboarding(
  deps: OnboardingDeps, input: IntakeInput, opts: { by: string; sourceEventId?: string } = { by: 'app' },
): Promise<StartResult> {
  if (opts.sourceEventId) {
    const seen = await deps.db.query<{ id: string }>(`SELECT id FROM onboardings WHERE source_event_id = $1`, [opts.sourceEventId]);
    if (seen[0]) return { ok: true, onboarding: (await getOnboarding(deps.db, seen[0].id))!, existing: true };
  }
  const services = (await listTemplates(deps.db)).map((t) => t.service);
  const v = await validateIntake(deps.db, input, services);
  if ('problems' in v) return { ok: false, problems: v.problems };

  const duplicate = await findDuplicate(deps.db, v.payload);
  const id = randomBytes(6).toString('hex');
  const inserted = await deps.db.query(
    `INSERT INTO onboardings (id, payload, status, duplicate_of, source_event_id, created_by, started_at)
     VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
    [id, JSON.stringify(v.payload), duplicate ? 'needs_confirmation' : 'running', duplicate, opts.sourceEventId ?? null, opts.by, deps.now().toISOString()],
  );
  if (inserted.length === 0) {
    // The same form event arrived twice at once.
    const seen = await deps.db.query<{ id: string }>(`SELECT id FROM onboardings WHERE source_event_id = $1`, [opts.sourceEventId ?? '']);
    return { ok: true, onboarding: (await getOnboarding(deps.db, seen[0]!.id))!, existing: true };
  }
  if (duplicate) {
    await askAboutDuplicate(deps, (await getOnboarding(deps.db, id))!);
    return { ok: true, onboarding: (await getOnboarding(deps.db, id))! };
  }
  return { ok: true, onboarding: await runOnboarding(deps, id) };
}

/** "A client named X already exists. Continue anyway / Cancel." in Slack (the app shows the same). */
async function askAboutDuplicate(deps: OnboardingDeps, o: Onboarding): Promise<void> {
  const token = await deps.vault.get(KEYS.slackBotToken);
  const conn = await getConnection(deps.db, 'slack');
  if (!token || conn?.status !== 'ok') return;
  try {
    const user = await userIdByEmail(token, o.payload.accountManagerEmail, deps.fetch);
    const channel = typeof user === 'string' ? user : (conn.details.channelId as string | undefined);
    if (!channel) return;
    await deps.fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        channel,
        text: `A client named ${o.duplicateOf} already exists. Continue onboarding ${o.payload.clientName} anyway?`,
        blocks: [
          { type: 'section', text: { type: 'mrkdwn', text: `A client named *${o.duplicateOf}* already exists. Continue onboarding *${o.payload.clientName}* anyway?` } },
          { type: 'actions', block_id: `onboarding:${o.id}`, elements: [
            { type: 'button', style: 'primary', text: { type: 'plain_text', text: 'Continue anyway' }, action_id: `onbgo:${o.id}`, value: o.id },
            { type: 'button', text: { type: 'plain_text', text: 'Cancel' }, action_id: `onbstop:${o.id}`, value: o.id },
          ] },
        ],
      }),
    });
  } catch {
    // The prompt is also on the onboarding page.
  }
}

export async function confirmDuplicate(deps: OnboardingDeps, id: string): Promise<Onboarding | null> {
  const moved = await deps.db.query(`UPDATE onboardings SET status = 'running' WHERE id = $1 AND status = 'needs_confirmation' RETURNING id`, [id]);
  if (moved.length === 0) return getOnboarding(deps.db, id);
  return runOnboarding(deps, id);
}

export async function cancelOnboarding(deps: OnboardingDeps, id: string): Promise<Onboarding | null> {
  await deps.db.query(`UPDATE onboardings SET status = 'cancelled', finished_at = $1 WHERE id = $2 AND status = 'needs_confirmation'`, [deps.now().toISOString(), id]);
  return getOnboarding(deps.db, id);
}

// ---------- Running ----------

async function ensureClient(db: Db, o: Onboarding): Promise<string> {
  if (o.clientId) return o.clientId;
  let slug = o.payload.slug;
  for (let n = 2; (await db.query(`SELECT 1 FROM clients WHERE slug = $1`, [slug])).length > 0; n++) slug = `${o.payload.slug.slice(0, 37)}-${n}`;
  const id = `client:${slug}`;
  await db.query(
    `INSERT INTO clients (id, agency_id, name, slug, monthly_budget_cents, owner, source, watched) VALUES ($1, $2, $3, $4, 0, $5, 'onboarding', FALSE)
     ON CONFLICT (id) DO NOTHING`,
    [id, MAIN_AGENCY_ID, o.payload.clientName, slug, o.payload.accountManagerName],
  );
  await db.query(`UPDATE onboardings SET client_id = $1 WHERE id = $2`, [id, o.id]);
  return id;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs every step that isn't done or skipped yet, in order. */
export async function runOnboarding(deps: OnboardingDeps, id: string): Promise<Onboarding> {
  let o = (await getOnboarding(deps.db, id))!;
  if (o.status === 'needs_confirmation' || o.status === 'cancelled') return o;
  await ensureClient(deps.db, o);
  o = (await getOnboarding(deps.db, id))!;
  const template = mergeTemplates(await listTemplates(deps.db), o.payload.services);
  const sleep = deps.sleep ?? defaultSleep;

  for (const name of STEPS) {
    const record = o.steps.find((s) => s.step === name)!;
    if (record.status === 'done' || record.status === 'skipped') continue;
    const adapter = deps.adapters?.[name] ?? REAL_STEPS[name];
    const ctx: StepContext = {
      deps, onboarding: o, template, record,
      saveProgress: async (p) => {
        record.progress = { ...record.progress, ...p };
        await saveStep(deps.db, id, record, deps.now());
      },
    };
    const reason = await adapter.unavailable(ctx);
    if (reason) {
      Object.assign(record, { status: 'skipped', detail: reason, error: null });
      await saveStep(deps.db, id, record, deps.now());
      o = (await getOnboarding(deps.db, id))!;
      continue;
    }
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      record.attempts += 1;
      try {
        const out = await adapter.run(ctx);
        if (isFail(out)) {
          // A known problem (bad token, no access) won't fix itself by retrying.
          Object.assign(record, { status: 'failed', error: failText(out) });
          break;
        }
        Object.assign(record, { status: 'done', externalId: out.externalId, externalUrl: out.externalUrl ?? null, detail: out.detail ?? null, error: null });
        break;
      } catch (err) {
        console.error(`[onboarding] ${id} ${name} attempt ${attempt} failed: ${err instanceof Error ? err.message : String(err)}`);
        Object.assign(record, { status: 'failed', error: 'This step could not be completed. Retry in a few minutes.' });
        if (attempt < MAX_ATTEMPTS) await sleep(2000 * 2 ** (attempt - 1));
      }
    }
    await saveStep(deps.db, id, record, deps.now());
    o = (await getOnboarding(deps.db, id))!;
  }

  const anyFailed = o.steps.some((s) => s.status === 'failed');
  await deps.db.query(`UPDATE onboardings SET status = $1, finished_at = $2 WHERE id = $3`, [anyFailed ? 'partial' : 'done', deps.now().toISOString(), id]);
  return (await getOnboarding(deps.db, id))!;
}

/** Retry: failed steps run again (finished ones are reused), and the summary is sent again. */
export async function retryOnboarding(deps: OnboardingDeps, id: string): Promise<Onboarding | null> {
  const o = await getOnboarding(deps.db, id);
  if (!o || o.status === 'needs_confirmation' || o.status === 'cancelled') return o;
  await deps.db.query(`UPDATE onboarding_steps SET status = 'pending', attempts = 0 WHERE onboarding_id = $1 AND (status = 'failed' OR step = 'summary')`, [id]);
  await deps.db.query(`UPDATE onboardings SET status = 'running', finished_at = NULL WHERE id = $1`, [id]);
  return runOnboarding(deps, id);
}

/** Corrects the contact's email (after a bounce) so the welcome email can be sent again. */
export async function updateContactEmail(deps: OnboardingDeps, id: string, email: string): Promise<string | null> {
  if (!EMAIL.test(email.trim())) return 'Enter a valid email address.';
  const o = await getOnboarding(deps.db, id);
  if (!o) return 'This onboarding no longer exists.';
  await deps.db.query(`UPDATE onboardings SET payload = payload || $1::jsonb WHERE id = $2`, [JSON.stringify({ contactEmail: email.trim().toLowerCase() }), id]);
  await deps.db.query(`UPDATE onboarding_steps SET status = 'failed' WHERE onboarding_id = $1 AND step = 'email'`, [id]);
  return null;
}

// ---------- The real steps ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const utcMs = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), 12);

const driveStep: StepAdapter = {
  async unavailable({ deps }) {
    const conn = await getConnection(deps.db, 'drive');
    if (conn?.status !== 'ok') return 'Google Drive isn’t connected (Setup, then Google Drive).';
    return (await deps.vault.get(KEYS.googleKey)) ? null : 'The Google key file is missing (Setup, then Google).';
  },
  async run({ deps, onboarding, template }) {
    const sa = parseServiceAccount((await deps.vault.get(KEYS.googleKey)) ?? '');
    if (isFail(sa)) return sa;
    const s = await driveSession(sa as Exclude<typeof sa, TestResult>, Math.floor(deps.now().getTime() / 1000), deps.fetch);
    if (isFail(s)) return s;
    const driveId = (await getConnection(deps.db, 'drive'))!.details.driveId as string;
    const made = await createClientFolders(s as Exclude<typeof s, TestResult>, driveId, onboarding.payload.clientName, template.folders);
    if (isFail(made)) return made;
    const m = made as { id: string; url: string };
    return { externalId: m.id, externalUrl: m.url, detail: `${template.folders.length} folders` };
  },
};

const boardStep: StepAdapter = {
  async unavailable({ deps }) {
    const conn = await getConnection(deps.db, 'clickup');
    return conn?.status === 'ok' && conn.details.spaceId ? null : 'ClickUp isn’t connected (Setup, then ClickUp).';
  },
  async run({ deps, onboarding, template, record, saveProgress }) {
    const token = (await deps.vault.get(KEYS.clickupToken)) ?? '';
    const d = (await getConnection(deps.db, 'clickup'))!.details;
    const target = { teamId: String(d.teamId), spaceId: String(d.spaceId), folderId: d.folderId ? String(d.folderId) : null };
    let listId = record.progress.listId as string | undefined;
    let url = record.progress.listUrl as string | undefined;
    if (!listId) {
      const list = await ensureList(deps.fetch, token, target, onboarding.payload.clientName);
      if (isFail(list)) return list;
      ({ id: listId, url } = list as { id: string; url: string });
      await saveProgress({ listId, listUrl: url });
    }
    const tasks = template.tasks.map((t) => {
      const due = addDays(onboarding.payload.startDate, t.offsetDays);
      return { name: t.name, dueMs: utcMs(due), due };
    });
    const count = await ensureTasks(deps.fetch, token, listId!, tasks);
    if (isFail(count)) return count;
    const first = tasks.map((t) => t.due).sort()[0];
    return { externalId: listId!, externalUrl: url ?? null, detail: `${count} tasks${first ? `, first due ${shortDate(first)}` : ''}` };
  },
};

const slackStep: StepAdapter = {
  async unavailable({ deps }) {
    const conn = await getConnection(deps.db, 'slack');
    return conn?.status === 'ok' && (await deps.vault.get(KEYS.slackBotToken)) ? null : 'Slack isn’t connected (Setup, then Slack).';
  },
  async run({ deps, onboarding, record, saveProgress }) {
    const token = (await deps.vault.get(KEYS.slackBotToken))!;
    const p = onboarding.payload;
    let channelId = record.progress.channelId as string | undefined;
    let name = record.progress.channelName as string | undefined;
    if (!channelId) {
      const ch = await createChannel(token, channelName(p.slug), deps.fetch);
      if (isFail(ch)) return ch;
      ({ id: channelId, name } = ch as { id: string; name: string });
      await saveProgress({ channelId, channelName: name });
    }
    const notFound: string[] = [];
    const ids: string[] = [];
    for (const email of [p.accountManagerEmail, ...p.teamEmails]) {
      const uid = await userIdByEmail(token, email, deps.fetch);
      if (isFail(uid)) return uid;
      if (uid === null) notFound.push(email);
      else if (!ids.includes(uid as string)) ids.push(uid as string);
    }
    const invited = await inviteToChannel(token, channelId!, ids, deps.fetch);
    if (isFail(invited)) return invited;
    if (!record.progress.pinned) {
      const links = onboarding.steps.filter((s) => s.status === 'done' && s.externalUrl).map((s) => `${s.step === 'drive' ? 'Drive folder' : 'ClickUp list'}: ${s.externalUrl}`);
      const text = [`Client: ${p.clientName}. Contact: ${p.contactName} (${p.contactEmail}). Start date: ${p.startDate}.`, ...links, p.notes ? `Notes: ${p.notes}` : ''].filter(Boolean).join('\n');
      const pinned = await postAndPin(token, channelId!, text, deps.fetch);
      if (isFail(pinned)) return pinned;
      await saveProgress({ pinned: true });
    }
    return { externalId: channelId!, externalUrl: null, detail: `#${name}${notFound.length ? `. Not invited (not in Slack): ${notFound.join(', ')}` : ''}` };
  },
};

export function welcomeEmail(p: Payload, template: ServiceTemplate, agencyName: string, kickoffUrl: string | null): { subject: string; text: string } {
  const lines = [
    `Hello ${p.contactName},`,
    '',
    `Welcome to ${agencyName}. We start on ${p.startDate}.`,
    '',
    'Your contact',
    `${p.accountManagerName}, ${p.accountManagerEmail}. Reply to this email to reach them.`,
    '',
  ];
  if (template.checklist.length > 0) {
    lines.push('What we need from you');
    template.checklist.forEach((c, i) => lines.push(`${i + 1}. ${c.item}. ${c.howTo}`));
    lines.push('');
  }
  lines.push('Kickoff call', kickoffUrl ? `Book a time that suits you: ${kickoffUrl}` : `${p.accountManagerName} will be in touch to book it.`, '', `${p.accountManagerName}`, agencyName);
  return { subject: `Welcome to ${agencyName}: your first steps`, text: lines.join('\n') };
}

const emailStep: StepAdapter = {
  async unavailable({ deps }) {
    return (await smtpConfig(deps.vault)) ? null : 'Email isn’t connected (Setup, then Email).';
  },
  async run({ deps, onboarding, template }) {
    const smtp = (await smtpConfig(deps.vault))!;
    const agency = (await deps.db.query<{ name: string; kickoff_url: string | null }>(`SELECT name, kickoff_url FROM agency WHERE id = $1`, [MAIN_AGENCY_ID]))[0];
    const p = onboarding.payload;
    const mail = welcomeEmail(p, template, agency?.name ?? smtp.fromName, agency?.kickoff_url ?? null);
    const sent = await sendMail({ ...smtp, fromName: p.accountManagerName }, { to: [p.contactEmail], ...mail, replyTo: p.accountManagerEmail }, deps.mail);
    if (isFail(sent)) return sent;
    return { externalId: 'sent', detail: `Welcome email sent to ${p.contactEmail}` };
  },
};

export function summaryText(o: Onboarding, elapsedSeconds: number, checklistItems: number): string {
  const label: Record<StepName, string> = { drive: 'Drive folder', board: 'ClickUp list', slack: 'Slack channel', email: 'Welcome email', summary: 'Summary' };
  const mins = Math.floor(elapsedSeconds / 60);
  const secs = Math.round(elapsedSeconds % 60);
  const failed = o.steps.some((s) => s.step !== 'summary' && s.status === 'failed');
  const lines = [`${failed ? 'Onboarding needs attention' : 'Onboarding complete'} · ${o.payload.clientName} · ${mins ? `${mins} min ` : ''}${secs} s`, ''];
  for (const s of o.steps.filter((x) => x.step !== 'summary')) {
    const what = [label[s.step], s.externalUrl, s.detail].filter(Boolean).join(' · ');
    if (s.status === 'done') lines.push(`Done: ${what}`);
    else if (s.status === 'skipped') lines.push(`Skipped: ${label[s.step]} · ${s.detail}`);
    else if (s.status === 'failed') lines.push(`Failed: ${label[s.step]} · ${s.error}`);
  }
  if (checklistItems > 0) lines.push('', `Waiting on client: ${checklistItems} access item${checklistItems === 1 ? '' : 's'}`);
  if (failed) lines.push('', 'Open the onboarding in the app and click Retry. Finished steps are not repeated.');
  return lines.join('\n');
}

const summaryStep: StepAdapter = {
  async unavailable({ deps }) {
    const conn = await getConnection(deps.db, 'slack');
    return conn?.status === 'ok' && (await deps.vault.get(KEYS.slackBotToken)) ? null : 'Slack isn’t connected, so the summary is on this page only.';
  },
  async run({ deps, onboarding, template }) {
    const token = (await deps.vault.get(KEYS.slackBotToken))!;
    const uid = await userIdByEmail(token, onboarding.payload.accountManagerEmail, deps.fetch);
    if (isFail(uid)) return uid;
    const channel = typeof uid === 'string' ? uid : ((await getConnection(deps.db, 'slack'))!.details.channelId as string);
    const elapsed = (deps.now().getTime() - new Date(onboarding.startedAt).getTime()) / 1000;
    const text = summaryText(onboarding, elapsed, template.checklist.length);
    const posted = await postAndPin(token, channel, text, deps.fetch).catch(() => null);
    if (!posted) throw new Error('Slack summary post failed');
    if (isFail(posted)) return posted;
    return { externalId: channel, detail: typeof uid === 'string' ? 'Sent to the account manager' : 'Posted in the digest channel' };
  },
};

export const REAL_STEPS: Record<StepName, StepAdapter> = {
  drive: driveStep, board: boardStep, slack: slackStep, email: emailStep, summary: summaryStep,
};
