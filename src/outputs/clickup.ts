// ClickUp with a personal API token. Creates one list per client in the chosen Space (or Folder) and
// its tasks from the in-app template. Lists and tasks are matched by name first, so a retry continues
// instead of duplicating.
import { fail, type FetchLike, type TestResult } from '../connections/types.js';

const API = 'https://api.clickup.com/api/v2';

export interface ClickUpTarget {
  teamId: string;
  spaceId: string;
  folderId: string | null;
}

export interface ClickUpSpace { id: string; name: string; teamId: string; teamName: string }

interface ClickUpError { err?: string; ECODE?: string }

export function mapClickUpError(status: number, body: ClickUpError): TestResult | null {
  const code = body.ECODE ?? '';
  if (status === 401 || code.startsWith('OAUTH_0')) return fail('clickup_invalid_token');
  if (status === 403 || status === 404 || code.startsWith('ACCESS_') || code.startsWith('SUBCAT_') || code.startsWith('PROJ_')) return fail('clickup_no_space');
  return null;
}

async function call<T>(fetchImpl: FetchLike, token: string, path: string, init: RequestInit = {}): Promise<T | TestResult> {
  const res = await fetchImpl(`${API}${path}`, { ...init, headers: { Authorization: token, 'Content-Type': 'application/json' } });
  const body = (await res.json()) as T & ClickUpError;
  if (!res.ok || (body as ClickUpError).err) {
    const mapped = mapClickUpError(res.status, body);
    if (mapped) return mapped;
    throw new Error(`ClickUp returned HTTP ${res.status}`);
  }
  return body;
}

const isFail = (x: unknown): x is TestResult => typeof x === 'object' && x !== null && 'ok' in x && (x as TestResult).ok === false;

/** Checks the token and lists every Space it can see, across its Workspaces. */
export async function testClickUp(token: string, fetchImpl: FetchLike): Promise<TestResult> {
  if (!token.trim().startsWith('pk_')) return fail('clickup_invalid_token');
  const teams = await call<{ teams: { id: string; name: string }[] }>(fetchImpl, token.trim(), '/team');
  if (isFail(teams)) return teams;
  const spaces: ClickUpSpace[] = [];
  for (const t of teams.teams) {
    const s = await call<{ spaces: { id: string; name: string }[] }>(fetchImpl, token.trim(), `/team/${t.id}/space?archived=false`);
    if (isFail(s)) return s;
    for (const sp of s.spaces) spaces.push({ id: sp.id, name: sp.name, teamId: t.id, teamName: t.name });
  }
  if (spaces.length === 0) return fail('clickup_no_space');
  return { ok: true, summary: `Connected. Found ${spaces.length} Space${spaces.length === 1 ? '' : 's'}: ${spaces.slice(0, 3).map((s) => s.name).join(', ')}${spaces.length > 3 ? ', and more' : ''}.`, details: { spaces } };
}

/** Finds the client's list by name, or creates it. */
export async function ensureList(fetchImpl: FetchLike, token: string, target: ClickUpTarget, name: string): Promise<{ id: string; url: string } | TestResult> {
  const base = target.folderId ? `/folder/${target.folderId}/list` : `/space/${target.spaceId}/list`;
  const existing = await call<{ lists: { id: string; name: string }[] }>(fetchImpl, token, `${base}?archived=false`);
  if (isFail(existing)) return existing;
  const found = existing.lists.find((l) => l.name === name);
  const list = found ?? await call<{ id: string }>(fetchImpl, token, base, { method: 'POST', body: JSON.stringify({ name }) });
  if (isFail(list)) return list;
  return { id: list.id, url: `https://app.clickup.com/${target.teamId}/v/li/${list.id}` };
}

/** Creates the tasks that aren't on the list yet. Returns how many tasks the list has now. */
export async function ensureTasks(
  fetchImpl: FetchLike, token: string, listId: string, tasks: { name: string; dueMs: number; description?: string }[],
): Promise<number | TestResult> {
  const existing = await call<{ tasks: { name: string }[] }>(fetchImpl, token, `/list/${listId}/task?archived=false&subtasks=false`);
  if (isFail(existing)) return existing;
  const have = new Set(existing.tasks.map((t) => t.name));
  for (const t of tasks) {
    if (have.has(t.name)) continue;
    const made = await call<{ id: string }>(fetchImpl, token, `/list/${listId}/task`, {
      method: 'POST', body: JSON.stringify({ name: t.name, due_date: t.dueMs, due_date_time: false, ...(t.description ? { description: t.description } : {}) }),
    });
    if (isFail(made)) return made;
    have.add(t.name);
  }
  return have.size;
}
