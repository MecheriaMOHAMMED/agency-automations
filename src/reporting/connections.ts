// Setting up and re-testing the reporting connections: email (SMTP), AI provider, Google key.
import { recordTest, removeConnection, updateDetails } from '../connections/store.js';
import { safeTest, type FetchLike, type TestResult } from '../connections/types.js';
import { parseServiceAccount, testGoogleKey } from '../connectors/ga4.js';
import { AI_PRESETS, testAi } from '../outputs/ai.js';
import { SMTP_PRESETS, testSmtp, type TransportFactory } from '../outputs/email.js';
import type { Db } from '../store/db.js';
import type { Vault } from '../web/vault.js';
import { KEYS, smtpConfig } from './run.js';

export interface ConnDeps {
  db: Db;
  vault: Vault;
  fetch: FetchLike;
  now: () => Date;
  mail?: TransportFactory;
}

const log = (what: string, raw?: string) => {
  if (raw) console.error(`[connections] ${what} failed: ${raw}`);
};

export interface EmailInput {
  preset: string;
  host: string;
  port: string;
  user: string;
  password: string;
  fromName: string;
}

/** Saves the email settings (password only when typed) and sends a test email. */
export async function setupEmail(d: ConnDeps, input: EmailInput): Promise<TestResult> {
  const preset = SMTP_PRESETS[input.preset] ?? SMTP_PRESETS.other!;
  const host = (input.host || preset.host).trim();
  const port = Number(input.port || preset.port);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.user.trim())) {
    return { ok: false, code: 'smtp_auth_failed', message: 'Enter the email address to send from.', fix: 'Use the full address, like reports@youragency.com.' };
  }
  if (!host || !Number.isInteger(port) || port <= 0) return { ok: false, code: 'smtp_unreachable', message: "The app can't reach the email server.", fix: 'Pick your provider, or enter the server and port your provider gives.' };
  const password = input.password.replace(/\s+/g, '') || (await d.vault.get(KEYS.smtpPassword)) || '';
  if (!password) return { ok: false, code: 'smtp_auth_failed', message: 'Paste the app password first.', fix: 'Create it in step 2, then paste it in the box.' };
  const cfg = { host, port, user: input.user.trim(), fromName: input.fromName.trim() || input.user.trim() };
  const { result, raw } = await safeTest('testing email', () => testSmtp({ ...cfg, password }, d.mail));
  log('SMTP test', raw);
  if (result.ok || !(await d.vault.get(KEYS.smtpPassword))) {
    await d.vault.set(KEYS.smtpConfig, JSON.stringify({ ...cfg, preset: input.preset }));
    if (input.password) await d.vault.set(KEYS.smtpPassword, password);
  }
  await recordTest(d.db, 'smtp', result, d.now());
  return result;
}

export interface AiInput {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export async function setupAi(d: ConnDeps, input: AiInput): Promise<TestResult> {
  const preset = AI_PRESETS[input.provider] ?? AI_PRESETS.other!;
  const cfg = { provider: input.provider in AI_PRESETS ? input.provider : 'other', baseUrl: (input.baseUrl || preset.baseUrl).trim(), model: (input.model || preset.model).trim() };
  const apiKey = input.apiKey.trim() || (await d.vault.get(KEYS.aiKey)) || '';
  if (preset.needsKey && !apiKey) return { ok: false, code: 'ai_invalid_key', message: 'Paste the API key first.', fix: 'Create a key with your provider (step 2) and paste it in the box.' };
  const { result, raw } = await safeTest('testing the AI provider', () => testAi({ ...cfg, apiKey }, d.fetch));
  log('AI test', raw);
  if (result.ok) {
    await d.vault.set(KEYS.aiConfig, JSON.stringify(cfg));
    if (input.apiKey.trim()) await d.vault.set(KEYS.aiKey, apiKey);
  } else if (result.options?.length && input.apiKey.trim()) {
    // The provider listed models for this key, so the key is good: keep it, so picking a model
    // doesn't mean pasting the key again.
    await d.vault.set(KEYS.aiKey, apiKey);
  }
  await recordTest(d.db, 'ai', result, d.now());
  return result;
}

export async function removeAi(d: ConnDeps): Promise<void> {
  await d.vault.delete(KEYS.aiConfig);
  await d.vault.delete(KEYS.aiKey);
  await removeConnection(d.db, 'ai');
}

export async function setupGoogle(d: ConnDeps, keyJson: string): Promise<TestResult> {
  const sa = parseServiceAccount(keyJson);
  if (!('client_email' in sa)) {
    await recordTest(d.db, 'google', sa, d.now());
    return sa;
  }
  const { result, raw } = await safeTest('testing the Google key', () => testGoogleKey(sa, Math.floor(d.now().getTime() / 1000), d.fetch));
  log('Google key test', raw);
  if (result.ok) await d.vault.set(KEYS.googleKey, keyJson);
  await recordTest(d.db, 'google', result, d.now());
  if (result.ok) await updateDetails(d.db, 'google', { clientEmail: sa.client_email });
  return result;
}

/** Re-tests a saved reporting connection from the Connections page. */
export async function retestReportingConnection(d: ConnDeps, kind: 'smtp' | 'ai' | 'google'): Promise<TestResult> {
  let outcome: { result: TestResult; raw?: string };
  if (kind === 'smtp') {
    const cfg = await smtpConfig(d.vault);
    outcome = cfg ? await safeTest('testing email', () => testSmtp(cfg, d.mail))
      : { result: { ok: false, code: 'smtp_auth_failed', message: 'Email is not set up yet.', fix: 'Open Setup, then Email.' } };
  } else if (kind === 'ai') {
    const raw = await d.vault.get(KEYS.aiConfig);
    outcome = raw ? await safeTest('testing the AI provider', async () => testAi({ ...JSON.parse(raw), apiKey: (await d.vault.get(KEYS.aiKey)) ?? '' }, d.fetch))
      : { result: { ok: false, code: 'ai_invalid_key', message: 'No AI provider is set up.', fix: 'Open Setup, then AI provider. Reports work without it, as numbers only.' } };
  } else {
    const key = await d.vault.get(KEYS.googleKey);
    const sa = key ? parseServiceAccount(key) : null;
    outcome = sa && 'client_email' in sa ? await safeTest('testing the Google key', () => testGoogleKey(sa, Math.floor(d.now().getTime() / 1000), d.fetch))
      : { result: { ok: false, code: 'google_bad_key_file', message: 'No Google key is saved.', fix: 'Open Setup, then Google, and upload the key file.' } };
  }
  log(`${kind} retest`, outcome.raw);
  await recordTest(d.db, kind, outcome.result, d.now());
  return outcome.result;
}
