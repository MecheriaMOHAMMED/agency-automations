// Re-testing the onboarding connections (Drive, ClickUp) from the Connections page.
import { getConnection, recordTest } from '../connections/store.js';
import { safeTest, type FetchLike, type TestResult } from '../connections/types.js';
import { parseServiceAccount } from '../connectors/ga4.js';
import { testClickUp } from '../outputs/clickup.js';
import { driveSession, testDrive } from '../outputs/drive.js';
import type { Db } from '../store/db.js';
import type { Vault } from '../web/vault.js';
import { KEYS } from './run.js';

export async function retestOnboardingConnection(d: { db: Db; vault: Vault; fetch: FetchLike; now: () => Date }, kind: 'drive' | 'clickup'): Promise<TestResult> {
  let outcome: { result: TestResult; raw?: string };
  if (kind === 'drive') {
    const driveId = (await getConnection(d.db, 'drive'))?.details.driveId as string | undefined;
    const sa = parseServiceAccount((await d.vault.get(KEYS.googleKey)) ?? '');
    outcome = !driveId || !('client_email' in sa)
      ? { result: { ok: false, code: 'drive_no_access', message: 'Google Drive is not set up yet.', fix: 'Open Setup, then Google Drive.' } }
      : await safeTest('testing Google Drive', async () => {
        const s = await driveSession(sa, Math.floor(d.now().getTime() / 1000), d.fetch);
        return 'token' in s ? testDrive(s, driveId) : s;
      });
  } else {
    const token = await d.vault.get(KEYS.clickupToken);
    outcome = token ? await safeTest('testing ClickUp', () => testClickUp(token, d.fetch))
      : { result: { ok: false, code: 'clickup_invalid_token', message: 'ClickUp is not set up yet.', fix: 'Open Setup, then ClickUp.' } };
    if (outcome.result.ok) {
      const space = (await getConnection(d.db, 'clickup'))?.details.spaceName as string | undefined;
      outcome.result = { ok: true, summary: space ? `Connected. New client lists go in the "${space}" Space.` : `${outcome.result.summary} Pick a Space to finish.` };
    }
  }
  if (outcome.raw) console.error(`[connections] ${kind} retest failed: ${outcome.raw}`);
  await recordTest(d.db, kind, outcome.result, d.now());
  return outcome.result;
}
