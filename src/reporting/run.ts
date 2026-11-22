// Client reporting: one report per client and period, drafted from facts, checked figure by figure,
// approved by a person, then emailed. A report with an unverified figure can never be sent.
import { randomBytes } from 'node:crypto';
import { getConnection } from '../connections/store.js';
import type { FetchLike, TestResult } from '../connections/types.js';
import { ga4Sessions, parseServiceAccount } from '../connectors/ga4.js';
import { diffDays, isFirstOfMonth, monthStart, subDays } from '../domain/dates.js';
import { localTime } from '../domain/localtime.js';
import { complete, type AiConfig } from '../outputs/ai.js';
import { sendMail, type SmtpConfig, type TransportFactory } from '../outputs/email.js';
import type { Db } from '../store/db.js';
import { getMainAgency } from '../web/agency.js';
import type { Vault } from '../web/vault.js';
import { buildFacts, previousPeriod, type FactRow, type Facts, type Period } from './facts.js';
import { buildPrompt, kpiLine, numbersOnlyDraft, periodLabel, type Tone } from './draft.js';
import { validateSummary } from './validate.js';

export const KEYS = {
  aiConfig: 'ai.config',
  aiKey: 'ai.key',
  smtpConfig: 'smtp.config',
  smtpPassword: 'smtp.password',
  googleKey: 'google.service_account',
  slackBotToken: 'slack.bot_token',
} as const;

export type ReportStatus = 'drafting' | 'drafted' | 'needs_review' | 'edited' | 'approved' | 'sent' | 'skipped' | 'failed';

export interface ReportingDeps {
  db: Db;
  vault: Vault;
  fetch: FetchLike;
  now: () => Date;
  mail?: TransportFactory;
}

export interface ReportConfig {
  clientId: string;
  cadence: 'weekly' | 'monthly';
  sendDay: number;
  sendTime: string;
  recipients: string[];
  tone: Tone;
  kpis: string[];
  active: boolean;
}

export interface Report {
  id: string;
  clientId: string;
  clientName: string;
  periodStart: string;
  periodEnd: string;
  facts: Facts;
  draftText: string;
  finalText: string | null;
  status: ReportStatus;
  numbersOnly: boolean;
  flaggedFigures: string[];
  note: string | null;
  createdAt: string;
  remindedAt: string | null;
  approvedBy: string | null;
  sentAt: string | null;
  error: string | null;
}

export const KPI_CHOICES = ['conversions', 'cpa', 'spend', 'ctr', 'clicks', 'impressions', 'sessions', 'conversion_rate'];
export const DEFAULT_CONFIG = (clientId: string): ReportConfig => ({
  clientId, cadence: 'weekly', sendDay: 1, sendTime: '08:00', recipients: [], tone: 'plain', kpis: ['conversions', 'cpa', 'spend'], active: false,
});

// ---------- Config ----------

interface ConfigRow { client_id: string; cadence: 'weekly' | 'monthly'; send_day: number; send_time: string; recipients: string[]; tone: Tone; kpis: string[]; active: boolean }
const toConfig = (r: ConfigRow): ReportConfig => ({
  clientId: r.client_id, cadence: r.cadence, sendDay: r.send_day, sendTime: r.send_time,
  recipients: r.recipients ?? [], tone: r.tone, kpis: r.kpis ?? [], active: r.active,
});

export async function getReportConfig(db: Db, clientId: string): Promise<ReportConfig> {
  const r = (await db.query<ConfigRow>(`SELECT * FROM report_configs WHERE client_id = $1`, [clientId]))[0];
  return r ? toConfig(r) : DEFAULT_CONFIG(clientId);
}

export async function listActiveConfigs(db: Db): Promise<ReportConfig[]> {
  return (await db.query<ConfigRow>(`SELECT * FROM report_configs WHERE active ORDER BY client_id`)).map(toConfig);
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Validates and saves a client's report settings. Returns a plain error, or null. */
export async function saveReportConfig(db: Db, c: ReportConfig): Promise<string | null> {
  if (!['weekly', 'monthly'].includes(c.cadence)) return 'Pick weekly or monthly.';
  if (!Number.isInteger(c.sendDay) || c.sendDay < 1 || c.sendDay > 7) return 'Pick the day the report goes out.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.sendTime)) return 'Enter the send time like 08:00.';
  const bad = c.recipients.find((r) => !EMAIL.test(r));
  if (bad) return `"${bad}" isn't a valid email address.`;
  if (c.active && c.recipients.length === 0) return 'Add at least one recipient before turning reports on.';
  if (c.kpis.length === 0 || c.kpis.some((k) => !KPI_CHOICES.includes(k))) return 'Pick at least one metric.';
  await db.query(
    `INSERT INTO report_configs (client_id, cadence, send_day, send_time, recipients, tone, kpis, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (client_id) DO UPDATE SET cadence = EXCLUDED.cadence, send_day = EXCLUDED.send_day,
       send_time = EXCLUDED.send_time, recipients = EXCLUDED.recipients, tone = EXCLUDED.tone,
       kpis = EXCLUDED.kpis, active = EXCLUDED.active`,
    [c.clientId, c.cadence, c.sendDay, c.sendTime, c.recipients, c.tone, c.kpis, c.active],
  );
  return null;
}

// ---------- Periods ----------

/** The period a report sent on `sendDate` covers, and the period it's compared with. */
export function periodsFor(cadence: 'weekly' | 'monthly', sendDate: string): { period: Period; previous: Period } {
  if (cadence === 'weekly') {
    const period = { start: subDays(sendDate, 7), end: subDays(sendDate, 1) };
    return { period, previous: previousPeriod(period) };
  }
  const end = subDays(monthStart(sendDate), 1);
  const period = { start: monthStart(end), end };
  const prevEnd = subDays(period.start, 1);
  return { period, previous: { start: monthStart(prevEnd), end: prevEnd } };
}

/** ISO weekday 1 (Monday) to 7 for a YYYY-MM-DD date. 1970-01-05 was a Monday. */
export const isoWeekday = (date: string): number => (((diffDays('1970-01-05', date) % 7) + 7) % 7) + 1;

export function isReportDue(c: ReportConfig, local: { date: string; time: string }): boolean {
  if (!c.active || local.time < c.sendTime) return false;
  return c.cadence === 'weekly' ? isoWeekday(local.date) === c.sendDay : isFirstOfMonth(local.date);
}

// ---------- Reading ----------

interface ReportRow {
  id: string; client_id: string; client_name: string; period_start: string; period_end: string; facts: Facts;
  draft_text: string; final_text: string | null; status: ReportStatus; numbers_only: boolean; flagged_figures: string[];
  note: string | null; created_at: string; reminded_at: string | null; approved_by: string | null; sent_at: string | null; error: string | null;
}
const toReport = (r: ReportRow): Report => ({
  id: r.id, clientId: r.client_id, clientName: r.client_name, periodStart: r.period_start, periodEnd: r.period_end,
  facts: r.facts, draftText: r.draft_text, finalText: r.final_text, status: r.status, numbersOnly: r.numbers_only,
  flaggedFigures: r.flagged_figures ?? [], note: r.note, createdAt: r.created_at, remindedAt: r.reminded_at,
  approvedBy: r.approved_by, sentAt: r.sent_at, error: r.error,
});
const SELECT = `SELECT r.*, c.name AS client_name FROM reports r JOIN clients c ON c.id = r.client_id`;

export async function getReport(db: Db, id: string): Promise<Report | null> {
  const r = (await db.query<ReportRow>(`${SELECT} WHERE r.id = $1`, [id]))[0];
  return r ? toReport(r) : null;
}

export async function listReports(db: Db, limit = 50): Promise<Report[]> {
  return (await db.query<ReportRow>(`${SELECT} ORDER BY r.seq DESC LIMIT $1`, [limit])).map(toReport);
}

/** The text that would be sent: the edited version when there is one. */
export const textOf = (r: Report): string => r.finalText ?? r.draftText;

// ---------- Generating ----------

async function factRows(db: Db, clientId: string, from: string, to: string): Promise<FactRow[]> {
  const rows = await db.query<{ source: string; entity_id: string; name: string | null; date: string; spend_cents: number; impressions: number; clicks: number; conversions: number }>(
    `SELECT m.source, m.entity_id, e.name, m.date, m.spend_cents, m.impressions, m.clicks, m.conversions
     FROM metrics_daily m LEFT JOIN entities e ON e.id = m.entity_id
     WHERE m.client_id = $1 AND m.level = 'adset' AND m.date >= $2 AND m.date <= $3`,
    [clientId, from, to],
  );
  return rows.map((r) => ({
    source: r.source, entityId: r.entity_id, entityName: r.name ?? r.entity_id, date: r.date,
    spendCents: r.spend_cents, impressions: r.impressions, clicks: r.clicks, conversions: r.conversions,
  }));
}

async function aiConfig(vault: Vault): Promise<AiConfig | null> {
  const raw = await vault.get(KEYS.aiConfig);
  if (!raw) return null;
  const cfg = JSON.parse(raw) as Omit<AiConfig, 'apiKey'>;
  return { ...cfg, apiKey: (await vault.get(KEYS.aiKey)) ?? '' };
}

export async function smtpConfig(vault: Vault): Promise<SmtpConfig | null> {
  const raw = await vault.get(KEYS.smtpConfig);
  const password = await vault.get(KEYS.smtpPassword);
  if (!raw || !password) return null;
  return { ...(JSON.parse(raw) as Omit<SmtpConfig, 'password'>), password };
}

interface Drafted {
  text: string;
  status: 'drafted' | 'needs_review';
  numbersOnly: boolean;
  flagged: string[];
  note: string | null;
}

/**
 * Writes the summary. AI is tried up to 3 times when the call fails; when its text has a figure not
 * in the facts it's regenerated once, then flagged "Needs review". Without AI (or when it can't be
 * reached) the numbers-only draft is used; every figure in it comes from the facts.
 */
export async function draftSummary(facts: Facts, tone: Tone, ai: AiConfig | null, fetchImpl: FetchLike): Promise<Drafted> {
  const numbersOnly = (note: string): Drafted => ({ text: numbersOnlyDraft(facts), status: 'drafted', numbersOnly: true, flagged: [], note });
  if (!ai) return numbersOnly('Numbers only: no AI provider is connected.');
  const prompt = buildPrompt(facts, tone);
  let failedChecks = 0;
  let last: { text: string; flagged: string[] } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let r;
    try {
      r = await complete(ai, prompt.system, prompt.user, fetchImpl);
    } catch {
      continue; // network or odd response: try again
    }
    if (!r.ok) return numbersOnly(`Numbers only: ${r.result.ok ? '' : r.result.message}`);
    const v = validateSummary(r.text, facts);
    if (v.ok) return { text: r.text, status: 'drafted', numbersOnly: false, flagged: [], note: null };
    last = { text: r.text, flagged: v.unverified };
    failedChecks++;
    if (failedChecks >= 2) break;
  }
  if (last) return { text: last.text, status: 'needs_review', numbersOnly: false, flagged: last.flagged, note: 'Needs review: unverified figure.' };
  return numbersOnly('Numbers only: the AI provider could not be reached.');
}

export type GenerateResult = { created: true; report: Report } | { created: false; report: Report };

/** Creates the report for one client and period, or returns the existing one (never a second). */
export async function generateReport(deps: ReportingDeps, clientId: string, period: Period, previous: Period): Promise<GenerateResult> {
  const id = randomBytes(6).toString('hex');
  const claimed = await deps.db.query(
    `INSERT INTO reports (id, client_id, period_start, period_end, facts, status, created_at)
     VALUES ($1, $2, $3, $4, '{}'::jsonb, 'drafting', $5) ON CONFLICT DO NOTHING RETURNING id`,
    [id, clientId, period.start, period.end, deps.now().toISOString()],
  );
  if (claimed.length === 0) {
    const existing = await deps.db.query<{ id: string }>(`SELECT id FROM reports WHERE client_id = $1 AND period_start = $2 AND period_end = $3`, [clientId, period.start, period.end]);
    return { created: false, report: (await getReport(deps.db, existing[0]!.id))! };
  }

  const client = (await deps.db.query<{ name: string; ga4_property_id: string | null }>(`SELECT name, ga4_property_id FROM clients WHERE id = $1`, [clientId]))[0]!;
  const agency = await getMainAgency(deps.db);
  const config = await getReportConfig(deps.db, clientId);
  const rows = await factRows(deps.db, clientId, previous.start, period.end);
  const expected = (await deps.db.query<{ source: string }>(`SELECT DISTINCT source FROM entities WHERE client_id = $1 AND watched`, [clientId])).map((r) => r.source);

  let sessions: { date: string; sessions: number }[] | undefined;
  const notes: string[] = [];
  if (client.ga4_property_id) {
    expected.push('ga4');
    const key = await deps.vault.get(KEYS.googleKey);
    const sa = key ? parseServiceAccount(key) : null;
    if (sa && 'client_email' in sa) {
      try {
        const got = await ga4Sessions(sa, client.ga4_property_id, previous.start, period.end, Math.floor(deps.now().getTime() / 1000), deps.fetch);
        if (Array.isArray(got)) sessions = got;
        else notes.push(`Google Analytics could not be read: ${got.ok ? '' : got.message}`);
      } catch {
        notes.push('Google Analytics could not be reached.');
      }
    } else {
      notes.push('Google Analytics is not connected.');
    }
  }

  const facts = buildFacts({
    client: client.name, currency: agency?.currency ?? 'USD', period, previous, rows,
    ...(sessions ? { sessions } : {}), kpis: config.kpis, expectedSources: expected,
  });
  if (facts.missing_sources.length > 0 && !notes.length) notes.push(`No data this period from: ${facts.missing_sources.join(', ')}.`);

  const drafted = await draftSummary(facts, config.tone, await aiConfig(deps.vault), deps.fetch);
  const note = [drafted.note, ...notes].filter(Boolean).join(' ') || null;
  await deps.db.query(
    `UPDATE reports SET facts = $1::jsonb, draft_text = $2, status = $3, numbers_only = $4, flagged_figures = $5::jsonb, note = $6 WHERE id = $7`,
    [JSON.stringify(facts), drafted.text, drafted.status, drafted.numbersOnly, JSON.stringify(drafted.flagged), note, id],
  );
  const report = (await getReport(deps.db, id))!;
  await postDraftToSlack(deps, report);
  return { created: true, report };
}

// ---------- Approving, editing, skipping, sending ----------

export type ActionResult = { ok: true; report: Report; message: string } | { ok: false; message: string };

const OPEN: ReportStatus[] = ['drafted', 'needs_review', 'edited'];

/** Saves an edited text. It's checked again: figures not in the facts keep it from being sent. */
export async function editReport(deps: ReportingDeps, id: string, text: string, by: string): Promise<ActionResult> {
  const r = await getReport(deps.db, id);
  if (!r) return { ok: false, message: 'This report no longer exists.' };
  if (!OPEN.includes(r.status)) return { ok: false, message: `This report is already ${r.status}.` };
  const v = validateSummary(text, r.facts);
  await deps.db.query(`UPDATE reports SET final_text = $1, status = $2, flagged_figures = $3::jsonb, approved_by = NULL WHERE id = $4`, [
    text, v.ok ? 'edited' : 'needs_review', JSON.stringify(v.unverified), id,
  ]);
  void by;
  const updated = (await getReport(deps.db, id))!;
  return v.ok
    ? { ok: true, report: updated, message: 'Saved. Every figure matches the data.' }
    : { ok: true, report: updated, message: `Saved, but these figures don't match the data: ${v.unverified.join(', ')}. Change or remove them before sending.` };
}

export async function skipReport(deps: ReportingDeps, id: string, by: string, reason = 'Skipped'): Promise<ActionResult> {
  const r = await getReport(deps.db, id);
  if (!r) return { ok: false, message: 'This report no longer exists.' };
  if (!OPEN.includes(r.status)) return { ok: false, message: `This report is already ${r.status}.` };
  await deps.db.query(`UPDATE reports SET status = 'skipped', approved_by = $1, note = COALESCE(note || ' ', '') || $2 WHERE id = $3`, [by, `${reason}.`, id]);
  return { ok: true, report: (await getReport(deps.db, id))!, message: 'Skipped. Nothing was sent.' };
}

export function reportEmail(r: Report, agencyName: string): { subject: string; text: string; html: string } {
  const label = periodLabel(r.periodStart, r.periodEnd);
  const body = textOf(r);
  const line = kpiLine(r.facts);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff;color:#18181B;font:15px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
<div style="max-width:600px;margin:0 auto">
<p style="color:#71717A;font-size:13px;margin:0 0 4px">${esc(agencyName)}</p>
<h1 style="font-size:20px;font-weight:600;margin:0 0 16px">${esc(r.clientName)} · ${esc(label)}</h1>
<p style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;background:#F4F4F5;border:1px solid #E4E4E7;border-radius:8px;padding:10px 12px">${esc(line)}</p>
${body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
</div></body></html>`;
  return { subject: `${r.clientName} · ${label} report`, text: `${line}\n\n${body}`, html };
}

/**
 * Approves and emails a report. Refused when any figure doesn't match the facts, from every path
 * (app, Slack, scheduler), and when email or recipients are missing.
 */
export async function approveAndSend(deps: ReportingDeps, id: string, by: string): Promise<ActionResult> {
  const r = await getReport(deps.db, id);
  if (!r) return { ok: false, message: 'This report no longer exists.' };
  if (!OPEN.includes(r.status)) return { ok: false, message: `This report is already ${r.status}.` };
  const v = validateSummary(textOf(r), r.facts);
  if (!v.ok || r.status === 'needs_review') {
    return { ok: false, message: `Not sent. These figures don't match the data: ${(v.unverified.length ? v.unverified : r.flaggedFigures).join(', ')}. Edit the text first.` };
  }
  const config = await getReportConfig(deps.db, r.clientId);
  if (config.recipients.length === 0) return { ok: false, message: 'Not sent. Add the client’s email address in the report settings first.' };
  const smtp = await smtpConfig(deps.vault);
  if (!smtp) return { ok: false, message: 'Not sent. Connect email first (Setup, then Email).' };

  const agency = await getMainAgency(deps.db);
  const mail = reportEmail(r, agency?.name ?? smtp.fromName);
  let sent: TestResult;
  try {
    sent = await sendMail(smtp, { to: config.recipients, ...mail }, deps.mail);
  } catch {
    sent = { ok: false, code: 'unknown', message: 'The email could not be sent.', fix: 'Try again in a minute.' };
  }
  const now = deps.now().toISOString();
  if (!sent.ok) {
    await deps.db.query(`UPDATE reports SET status = 'failed', error = $1, approved_by = $2, approved_at = $3 WHERE id = $4`, [sent.message, by, now, id]);
    return { ok: false, message: `Not sent. ${sent.message} ${sent.fix}` };
  }
  await deps.db.query(`UPDATE reports SET status = 'sent', approved_by = $1, approved_at = $2, sent_at = $2, error = NULL WHERE id = $3`, [by, now, id]);
  return { ok: true, report: (await getReport(deps.db, id))!, message: `Sent to ${config.recipients.join(', ')}.` };
}

/** A failed send can be retried after fixing email. */
export async function retryFailed(deps: ReportingDeps, id: string, by: string): Promise<ActionResult> {
  await deps.db.query(`UPDATE reports SET status = 'drafted' WHERE id = $1 AND status = 'failed'`, [id]);
  return approveAndSend(deps, id, by);
}

// ---------- Slack ----------

async function slackTarget(deps: ReportingDeps): Promise<{ token: string; channel: string } | null> {
  const conn = await getConnection(deps.db, 'slack');
  const token = await deps.vault.get(KEYS.slackBotToken);
  const channel = conn?.details.channelId as string | undefined;
  return conn && token && channel ? { token, channel } : null;
}

async function slackPost(deps: ReportingDeps, payload: { text: string; blocks?: unknown[] }): Promise<void> {
  const target = await slackTarget(deps);
  if (!target) return;
  try {
    await deps.fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel: target.channel, ...payload }),
    });
  } catch {
    // Slack is optional for reports; the draft is always in the app.
  }
}

const escMrkdwn = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function postDraftToSlack(deps: ReportingDeps, r: Report): Promise<void> {
  const appUrl = (await deps.db.query<{ app_url: string | null }>(`SELECT app_url FROM agency WHERE id = 'main'`))[0]?.app_url;
  const label = periodLabel(r.periodStart, r.periodEnd);
  const blocks: unknown[] = [
    { type: 'section', text: { type: 'mrkdwn', text: `*Report ready · ${escMrkdwn(r.clientName)} · ${label}*` } },
    { type: 'section', text: { type: 'mrkdwn', text: escMrkdwn(textOf(r)).slice(0, 2900) } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: escMrkdwn(kpiLine(r.facts)) }] },
  ];
  if (r.status === 'needs_review') {
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*Needs review: unverified figure* ${escMrkdwn(r.flaggedFigures.join(', '))}` } });
  }
  const elements: unknown[] = [];
  if (r.status !== 'needs_review') elements.push({ type: 'button', style: 'primary', text: { type: 'plain_text', text: 'Approve and send' }, action_id: `rapprove:${r.id}`, value: r.id });
  if (appUrl) elements.push({ type: 'button', text: { type: 'plain_text', text: 'Edit' }, url: `${appUrl}/reports/${r.id}`, action_id: `redit:${r.id}` });
  elements.push({ type: 'button', text: { type: 'plain_text', text: 'Skip this period' }, action_id: `rskip:${r.id}`, value: r.id });
  blocks.push({ type: 'actions', block_id: `report:${r.id}`, elements });
  await slackPost(deps, { text: `Report ready · ${r.clientName} · ${label}`, blocks });
}

// ---------- Schedule and reminders ----------

export const REMIND_AFTER_HOURS = 24;
export const SKIP_AFTER_HOURS = 48;

/** Generates every report that's due now (agency-local), once. Returns how many were created. */
export async function runDueReports(deps: ReportingDeps): Promise<number> {
  const agency = await getMainAgency(deps.db);
  if (!agency) return 0;
  const local = localTime(deps.now(), agency.timezone);
  let created = 0;
  for (const c of await listActiveConfigs(deps.db)) {
    if (!isReportDue(c, local)) continue;
    const { period, previous } = periodsFor(c.cadence, local.date);
    const g = await generateReport(deps, c.clientId, period, previous);
    if (g.created) created++;
  }
  return created;
}

/** One reminder after 24 hours without an answer; after 48 hours the report is skipped. */
export async function processReminders(deps: ReportingDeps): Promise<{ reminded: number; skipped: number }> {
  const now = deps.now();
  const hours = (iso: string) => (now.getTime() - new Date(iso).getTime()) / 3_600_000;
  let reminded = 0;
  let skipped = 0;
  const open = await deps.db.query<{ id: string; created_at: string; reminded_at: string | null }>(
    `SELECT id, created_at, reminded_at FROM reports WHERE status IN ('drafted', 'needs_review', 'edited')`,
  );
  for (const o of open) {
    const age = hours(o.created_at);
    const r = (await getReport(deps.db, o.id))!;
    if (age >= SKIP_AFTER_HOURS) {
      await skipReport(deps, o.id, 'system', 'No answer within 48 hours');
      await slackPost(deps, { text: `Report for ${r.clientName} (${periodLabel(r.periodStart, r.periodEnd)}) was skipped: no answer within 48 hours. Nothing was sent.` });
      skipped++;
    } else if (age >= REMIND_AFTER_HOURS && !o.reminded_at) {
      await deps.db.query(`UPDATE reports SET reminded_at = $1 WHERE id = $2`, [now.toISOString(), o.id]);
      await slackPost(deps, { text: `Reminder: the report for ${r.clientName} (${periodLabel(r.periodStart, r.periodEnd)}) is waiting for approval. It will be skipped in 24 hours.` });
      reminded++;
    }
  }
  return { reminded, skipped };
}

export const weeklyPeriodDays = (p: Period): number => diffDays(p.start, p.end) + 1;
