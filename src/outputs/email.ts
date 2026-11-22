// Email over SMTP (nodemailer). The guided default is a Gmail app password. The transport is
// injectable so tests never open a socket.
import nodemailer from 'nodemailer';
import { fail, type TestResult } from '../connections/types.js';

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  fromName: string;
}

export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

export interface MailTransport {
  verify(): Promise<unknown>;
  sendMail(m: { from: string; to: string; subject: string; text: string; html?: string; replyTo?: string }): Promise<unknown>;
}

export type TransportFactory = (cfg: SmtpConfig) => MailTransport;

export const SMTP_PRESETS: Record<string, { label: string; host: string; port: number }> = {
  gmail: { label: 'Gmail or Google Workspace', host: 'smtp.gmail.com', port: 465 },
  outlook: { label: 'Outlook or Microsoft 365', host: 'smtp.office365.com', port: 587 },
  zoho: { label: 'Zoho Mail', host: 'smtp.zoho.com', port: 465 },
  other: { label: 'Other email provider', host: '', port: 587 },
};

export const nodemailerTransport: TransportFactory = (cfg) =>
  nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: { user: cfg.user, pass: cfg.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
  });

/** Maps an SMTP error to a catalogue result, or null when it isn't one we know. */
export function mapSmtpError(err: unknown): TestResult | null {
  const e = err as { code?: string; responseCode?: number; message?: string; response?: string };
  const text = `${e.message ?? ''} ${e.response ?? ''}`.toLowerCase();
  if (text.includes('application-specific password required') || text.includes('5.7.9')) return fail('smtp_2fa_off');
  if (e.code === 'EAUTH' || e.responseCode === 535 || e.responseCode === 534) return fail('smtp_auth_failed');
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ENOTFOUND'].includes(e.code ?? '')) return fail('smtp_unreachable');
  return null;
}

const fromHeader = (cfg: SmtpConfig) => `"${cfg.fromName.replace(/"/g, '')}" <${cfg.user}>`;

export async function sendMail(cfg: SmtpConfig, msg: MailMessage, factory: TransportFactory = nodemailerTransport): Promise<TestResult> {
  try {
    await factory(cfg).sendMail({
      from: fromHeader(cfg), to: msg.to.join(', '), subject: msg.subject, text: msg.text,
      ...(msg.html ? { html: msg.html } : {}), ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
    });
    return { ok: true, summary: `Sent to ${msg.to.join(', ')}.` };
  } catch (err) {
    const mapped = mapSmtpError(err);
    if (mapped) return mapped;
    throw err;
  }
}

/** Logs in, then sends a test email to the account's own address. */
export async function testSmtp(cfg: SmtpConfig, factory: TransportFactory = nodemailerTransport): Promise<TestResult> {
  try {
    await factory(cfg).verify();
  } catch (err) {
    const mapped = mapSmtpError(err);
    if (mapped) return mapped;
    throw err;
  }
  const sent = await sendMail(cfg, {
    to: [cfg.user], subject: 'Test email from your agency automations',
    text: 'This is a test email from your agency automations. Email is connected.',
  }, factory);
  return sent.ok ? { ok: true, summary: `Sent a test email to ${cfg.user}.` } : sent;
}
