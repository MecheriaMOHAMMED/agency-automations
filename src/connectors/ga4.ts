// Google Analytics 4 (read-only, analytics.readonly) with a service account key the user uploads.
// The JWT is signed with node:crypto; no Google SDK. The same key later serves Google Drive.
import { createSign } from 'node:crypto';
import { fail, type FetchLike, type TestResult } from '../connections/types.js';

export const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATA_API = 'https://analyticsdata.googleapis.com/v1beta';

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
}

/** Reads an uploaded key file. Returns a catalogue failure when it isn't a service account key. */
export function parseServiceAccount(json: string): ServiceAccount | TestResult {
  try {
    const k = JSON.parse(json) as Partial<ServiceAccount> & { type?: string };
    if (k.type !== 'service_account' || !k.client_email || !k.private_key?.includes('PRIVATE KEY')) return fail('google_bad_key_file');
    return { client_email: k.client_email, private_key: k.private_key, ...(k.project_id ? { project_id: k.project_id } : {}) };
  } catch {
    return fail('google_bad_key_file');
  }
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString('base64url');

/** A signed JWT assertion for the token endpoint. `nowSeconds` is passed in. */
export function signJwt(sa: ServiceAccount, scope: string, nowSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope, aud: TOKEN_URL, iat: nowSeconds, exp: nowSeconds + 3600 }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

export async function accessToken(sa: ServiceAccount, scope: string, nowSeconds: number, fetchImpl: FetchLike): Promise<string | TestResult> {
  let assertion: string;
  try {
    assertion = signJwt(sa, scope, nowSeconds);
  } catch {
    return fail('google_bad_key_file');
  }
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  const body = (await res.json()) as { access_token?: string; error?: string };
  if (res.ok && body.access_token) return body.access_token;
  if (body.error === 'invalid_grant' || body.error === 'invalid_client' || res.status === 400 || res.status === 401) return fail('google_bad_key_file');
  throw new Error(`Google token endpoint returned HTTP ${res.status}`);
}

interface GoogleError {
  error?: { code?: number; status?: string; message?: string; details?: { reason?: string }[] };
}

export function mapGa4Error(status: number, body: GoogleError, propertyId: string): TestResult | null {
  const e = body.error;
  const reasons = (e?.details ?? []).map((d) => d.reason ?? '');
  if (reasons.includes('SERVICE_DISABLED') || /has not been used|is disabled/i.test(e?.message ?? '')) {
    return fail('google_api_disabled', { api: 'Google Analytics Data API' });
  }
  if (status === 403 || status === 404 || e?.status === 'PERMISSION_DENIED' || e?.status === 'NOT_FOUND') return fail('ga4_no_access', { property: propertyId });
  if (status === 400 && /property/i.test(e?.message ?? '')) return fail('ga4_no_access', { property: propertyId });
  return null;
}

/** Daily sessions for a property between two dates (inclusive). */
export async function ga4Sessions(
  sa: ServiceAccount, propertyId: string, from: string, to: string, nowSeconds: number, fetchImpl: FetchLike,
): Promise<{ date: string; sessions: number }[] | TestResult> {
  const id = propertyId.trim().replace(/^properties\//, '');
  if (!/^\d+$/.test(id)) return fail('ga4_no_access', { property: propertyId || '(empty)' });
  const token = await accessToken(sa, GA4_SCOPE, nowSeconds, fetchImpl);
  if (typeof token !== 'string') return token;
  const res = await fetchImpl(`${DATA_API}/properties/${id}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }], limit: 1000 }),
  });
  const body = (await res.json()) as GoogleError & { rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[] };
  if (!res.ok || body.error) {
    const mapped = mapGa4Error(res.status, body, id);
    if (mapped) return mapped;
    throw new Error(`GA4 returned HTTP ${res.status}`);
  }
  return (body.rows ?? []).map((r) => {
    const v = r.dimensionValues[0]!.value;
    return { date: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, sessions: Number(r.metricValues[0]!.value) || 0 };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

/** Checks the key can get a token. */
export async function testGoogleKey(sa: ServiceAccount, nowSeconds: number, fetchImpl: FetchLike): Promise<TestResult> {
  const token = await accessToken(sa, GA4_SCOPE, nowSeconds, fetchImpl);
  if (typeof token !== 'string') return token;
  return { ok: true, summary: `Key accepted for ${sa.client_email}.`, details: { clientEmail: sa.client_email } };
}

/** Checks one property can be read: yesterday's sessions. */
export async function testGa4Property(
  sa: ServiceAccount, propertyId: string, yesterday: string, nowSeconds: number, fetchImpl: FetchLike,
): Promise<TestResult> {
  const rows = await ga4Sessions(sa, propertyId, yesterday, yesterday, nowSeconds, fetchImpl);
  if (!Array.isArray(rows)) return rows;
  const total = rows.reduce((a, r) => a + r.sessions, 0);
  return { ok: true, summary: `Read ${total.toLocaleString('en-US')} sessions for yesterday.` };
}
