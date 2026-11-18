// Users, passwords, sessions and invites. The clock is injected; nothing here reads it directly.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { Db } from '../store/db.js';

export type Role = 'owner' | 'member';
export type Theme = 'system' | 'light' | 'dark';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  theme: Theme;
}

export const MIN_PASSWORD_LENGTH = 10;
export const SESSION_DAYS = 30;
export const INVITE_DAYS = 7;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

const scryptAsync = (password: string, salt: Buffer, keylen: number, opts: { N: number; r: number; p: number }) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, keylen, { ...opts, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, r, p, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !n || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length, {
    N: Number(n), r: Number(r), p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export const normaliseEmail = (email: string): string => email.trim().toLowerCase();
const isEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');
const newToken = (): string => randomBytes(32).toString('base64url');
const plusDays = (d: Date, days: number): string => new Date(d.getTime() + days * 86_400_000).toISOString();

export type AuthResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** Plain-language checks for a new account. Returns the first problem, or null. */
export function validateAccount(input: { name: string; email: string; password: string }): string | null {
  if (!input.name.trim()) return 'Enter your name.';
  if (!isEmail(normaliseEmail(input.email))) return 'Enter a valid email address, like name@agency.com.';
  if (input.password.length < MIN_PASSWORD_LENGTH) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  return null;
}

interface UserRow { id: string; email: string; name: string; role: Role; theme: Theme; password_hash: string }
const toUser = (r: UserRow): User => ({ id: r.id, email: r.email, name: r.name, role: r.role, theme: r.theme });

export async function hasOwner(db: Db): Promise<boolean> {
  return (await db.query(`SELECT 1 FROM users WHERE role = 'owner'`)).length > 0;
}

async function insertUser(db: Db, input: { name: string; email: string; password: string }, role: Role, now: Date) {
  const problem = validateAccount(input);
  if (problem) return { ok: false as const, error: problem };
  const email = normaliseEmail(input.email);
  if ((await db.query(`SELECT 1 FROM users WHERE email = $1`, [email])).length > 0) {
    return { ok: false as const, error: 'An account with this email already exists. Sign in instead.' };
  }
  const user: User = { id: randomUUID(), email, name: input.name.trim(), role, theme: 'system' };
  await db.query(
    `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [user.id, user.email, user.name, await hashPassword(input.password), role, now.toISOString()],
  );
  return { ok: true as const, value: user };
}

/** Creates the owner. Only possible while no owner exists. */
export async function createOwner(
  db: Db, input: { name: string; email: string; password: string }, now: Date,
): Promise<AuthResult<User>> {
  if (await hasOwner(db)) return { ok: false, error: 'This app already has an owner. Sign in instead.' };
  try {
    return await insertUser(db, input, 'owner', now);
  } catch {
    // A concurrent request created the owner first (unique index on the owner role).
    return { ok: false, error: 'This app already has an owner. Sign in instead.' };
  }
}

// Failed sign-ins per email, kept in memory. Ten failures lock that email for 15 minutes.
const FAIL_LIMIT = 10;
const FAIL_WINDOW_MS = 15 * 60_000;
const failures = new Map<string, { count: number; since: number }>();
export const resetLoginLimits = (): void => failures.clear();

export async function login(
  db: Db, emailInput: string, password: string, now: Date,
): Promise<AuthResult<{ user: User; token: string }>> {
  const email = normaliseEmail(emailInput);
  const f = failures.get(email);
  if (f && now.getTime() - f.since < FAIL_WINDOW_MS && f.count >= FAIL_LIMIT) {
    return { ok: false, error: 'Too many attempts. Wait 15 minutes, then try again.' };
  }
  const row = (await db.query<UserRow>(`SELECT * FROM users WHERE email = $1`, [email]))[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    const current = f && now.getTime() - f.since < FAIL_WINDOW_MS ? f : { count: 0, since: now.getTime() };
    failures.set(email, { count: current.count + 1, since: current.since });
    return { ok: false, error: 'That email and password do not match.' };
  }
  failures.delete(email);
  return { ok: true, value: { user: toUser(row), token: await createSession(db, row.id, now) } };
}

export async function createSession(db: Db, userId: string, now: Date): Promise<string> {
  const token = newToken();
  await db.query(`INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ($1, $2, $3)`, [
    tokenHash(token), userId, plusDays(now, SESSION_DAYS),
  ]);
  return token;
}

/** The signed-in user for a session token, or null when missing, unknown or expired. */
export async function userForSession(db: Db, token: string | undefined, now: Date): Promise<User | null> {
  if (!token) return null;
  const row = (await db.query<UserRow & { expires_at: string }>(
    `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = $1`,
    [tokenHash(token)],
  ))[0];
  if (!row) return null;
  if (row.expires_at <= now.toISOString()) {
    await db.query(`DELETE FROM sessions WHERE id_hash = $1`, [tokenHash(token)]);
    return null;
  }
  return toUser(row);
}

export async function endSession(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.query(`DELETE FROM sessions WHERE id_hash = $1`, [tokenHash(token)]);
}

export async function setTheme(db: Db, userId: string, theme: Theme): Promise<void> {
  await db.query(`UPDATE users SET theme = $1 WHERE id = $2`, [theme, userId]);
}

export async function listUsers(db: Db): Promise<User[]> {
  return (await db.query<UserRow>(`SELECT * FROM users ORDER BY role DESC, created_at`)).map(toUser);
}

/** A one-time invite link token, valid for INVITE_DAYS. Only the hash is stored. */
export async function createInvite(db: Db, createdBy: User, now: Date): Promise<AuthResult<string>> {
  if (createdBy.role !== 'owner') return { ok: false, error: 'Only the owner can invite people.' };
  const token = newToken();
  await db.query(`INSERT INTO invites (token_hash, created_by, expires_at) VALUES ($1, $2, $3)`, [
    tokenHash(token), createdBy.id, plusDays(now, INVITE_DAYS),
  ]);
  return { ok: true, value: token };
}

export async function inviteIsValid(db: Db, token: string, now: Date): Promise<boolean> {
  const row = (await db.query<{ expires_at: string; used_at: string | null }>(
    `SELECT expires_at, used_at FROM invites WHERE token_hash = $1`, [tokenHash(token)],
  ))[0];
  return !!row && row.used_at === null && row.expires_at > now.toISOString();
}

export async function acceptInvite(
  db: Db, token: string, input: { name: string; email: string; password: string }, now: Date,
): Promise<AuthResult<User>> {
  if (!(await inviteIsValid(db, token, now))) {
    return { ok: false, error: 'This invite link has expired or was already used. Ask the owner for a new one.' };
  }
  const created = await insertUser(db, input, 'member', now);
  if (created.ok) {
    await db.query(`UPDATE invites SET used_at = $1 WHERE token_hash = $2`, [now.toISOString(), tokenHash(token)]);
  }
  return created;
}
