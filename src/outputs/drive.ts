// Google Drive, with the same service account key as GA4, on a Shared drive (service accounts have no
// storage of their own). Creates folders only. Before creating, it looks for a folder of the same name
// in the same place, so a retry after a crash never makes a second one.
import { fail, type FetchLike, type TestResult } from '../connections/types.js';
import { accessToken, type ServiceAccount } from '../connectors/ga4.js';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const API = 'https://www.googleapis.com/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';

/** The id in a Drive link (https://drive.google.com/drive/folders/<id>), or the id itself. */
export function driveIdFromLink(link: string): string | null {
  const s = link.trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(s) ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}

interface DriveError { error?: { code?: number; message?: string; errors?: { reason?: string }[] } }

export function mapDriveError(status: number, body: DriveError): TestResult | null {
  const reasons = (body.error?.errors ?? []).map((e) => e.reason ?? '');
  const msg = body.error?.message ?? '';
  if (/has not been used|is disabled/i.test(msg) || reasons.includes('accessNotConfigured')) return fail('google_api_disabled', { api: 'Google Drive API' });
  if (reasons.includes('storageQuotaExceeded') || /storage quota/i.test(msg)) return fail('drive_not_shared_drive');
  if (status === 404 || reasons.includes('notFound')) return fail('drive_not_shared_drive');
  if (status === 403 || reasons.includes('insufficientFilePermissions') || reasons.includes('teamDriveMembershipRequired')) return fail('drive_no_access');
  return null;
}

export interface DriveSession {
  token: string;
  fetch: FetchLike;
}

export async function driveSession(sa: ServiceAccount, nowSeconds: number, fetchImpl: FetchLike): Promise<DriveSession | TestResult> {
  const token = await accessToken(sa, DRIVE_SCOPE, nowSeconds, fetchImpl);
  return typeof token === 'string' ? { token, fetch: fetchImpl } : token;
}

async function call<T>(s: DriveSession, url: string, init: RequestInit = {}): Promise<T | TestResult> {
  const res = await s.fetch(url, { ...init, headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });
  const body = (res.status === 204 ? {} : await res.json()) as T & DriveError;
  if (!res.ok || (body as DriveError).error) {
    const mapped = mapDriveError(res.status, body);
    if (mapped) return mapped;
    throw new Error(`Drive returned HTTP ${res.status}`);
  }
  return body;
}

const isFail = (x: unknown): x is TestResult => typeof x === 'object' && x !== null && 'ok' in x && (x as TestResult).ok === false;

export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

/** Finds a folder by name directly inside `parentId`, or creates it. */
export async function ensureFolder(s: DriveSession, driveId: string, parentId: string, name: string): Promise<string | TestResult> {
  const q = `name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and '${parentId}' in parents and mimeType = '${FOLDER}' and trashed = false`;
  const params = new URLSearchParams({ q, corpora: 'drive', driveId, includeItemsFromAllDrives: 'true', supportsAllDrives: 'true', fields: 'files(id,name)' });
  const found = await call<{ files?: { id: string }[] }>(s, `${API}/files?${params.toString()}`);
  if (isFail(found)) return found;
  if (found.files?.[0]) return found.files[0].id;
  const created = await call<{ id: string }>(s, `${API}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }),
  });
  return isFail(created) ? created : created.id;
}

/** Creates "<Client name>" in the Shared drive and the template's folders inside it ("Ads/Meta" makes two levels). */
export async function createClientFolders(s: DriveSession, driveId: string, clientName: string, paths: string[]): Promise<{ id: string; url: string } | TestResult> {
  const root = await ensureFolder(s, driveId, driveId, clientName);
  if (isFail(root)) return root;
  const made = new Map<string, string>([['', root as string]]);
  for (const path of paths) {
    const parts = path.split('/').map((p) => p.trim()).filter(Boolean);
    let parent = root as string;
    let sofar = '';
    for (const part of parts) {
      sofar = sofar ? `${sofar}/${part}` : part;
      const known = made.get(sofar);
      if (known) {
        parent = known;
        continue;
      }
      const id = await ensureFolder(s, driveId, parent, part);
      if (isFail(id)) return id;
      made.set(sofar, id as string);
      parent = id as string;
    }
  }
  return { id: root as string, url: folderUrl(root as string) };
}

/** Checks the Shared drive: it exists, is a Shared drive, and the app can create (and delete) a folder in it. */
export async function testDrive(s: DriveSession, driveId: string): Promise<TestResult> {
  const drive = await call<{ id: string; name: string }>(s, `${API}/drives/${driveId}`);
  if (isFail(drive)) return drive;
  const probe = await call<{ id: string }>(s, `${API}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST', body: JSON.stringify({ name: 'Agency automations test (safe to delete)', mimeType: FOLDER, parents: [driveId] }),
  });
  if (isFail(probe)) return probe;
  await call(s, `${API}/files/${probe.id}?supportsAllDrives=true`, { method: 'DELETE' });
  return { ok: true, summary: `Connected to the Shared drive "${drive.name}". A test folder was created and removed.`, details: { driveId, driveName: drive.name } };
}
