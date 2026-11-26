// The connection contract (docs/SPEC.md section 5). A test either succeeds with a short summary
// for the user, or fails with a catalogued code whose message and fix the user sees.
import { describeError, type ErrorCode } from './errors.js';

export type ConnectionKind = 'meta_ads' | 'google_ads_script' | 'csv' | 'slack' | 'smtp' | 'ai' | 'google' | 'drive' | 'clickup';

export type TestResult =
  | { ok: true; summary: string; details?: Record<string, unknown> }
  | {
      ok: false; code: ErrorCode; message: string; fix: string;
      /** The provider's own words, when they help (never a secret). */
      providerSaid?: string;
      /** Values the user can pick instead, like the models their key can use. */
      options?: string[];
    };

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function fail(code: ErrorCode, params: Record<string, string> = {}): TestResult {
  return { ok: false, code, ...describeError(code, params) };
}

/**
 * Runs a test, turning any unexpected error (network failure, odd response) into the generic
 * catalogue entry. The raw error is returned separately for the server log, never for the screen.
 */
export async function safeTest(action: string, run: () => Promise<TestResult>): Promise<{ result: TestResult; raw?: string }> {
  try {
    return { result: await run() };
  } catch (err) {
    return { result: fail('unknown', { action }), raw: err instanceof Error ? err.message : String(err) };
  }
}
