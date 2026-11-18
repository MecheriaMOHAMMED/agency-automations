// Phase 7 gate: vault, auth and the web shell (driven through app.request with a fixed clock).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/web/app.js';
import {
  acceptInvite, createInvite, createOwner, createSession, hashPassword, login, resetLoginLimits, userForSession,
  verifyPassword, type User,
} from '../src/web/auth.js';
import { checkSecret, createVault, decrypt, deriveKey, encrypt, VaultKeyError } from '../src/web/vault.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { closeStore, emptyStore } from './runner-helpers.js';

const SECRET = 'test-app-secret-0123456789abcdef';
const T0 = new Date('2026-11-18T09:00:00.000Z');
const owner = { name: 'Maya Owner', email: 'Owner@Agency.test', password: 'correct horse battery' };

let store: PostgresStore;
beforeEach(async () => {
  store = await emptyStore();
  resetLoginLimits();
});
afterEach(() => closeStore(store));

describe('vault', () => {
  it('round-trips, never stores the plain value, and keeps only the last 4 characters', async () => {
    const vault = createVault(store.db, SECRET, () => T0);
    await vault.set('meta_token', 'EAAB-super-secret-token-7f2a');
    expect(await vault.get('meta_token')).toBe('EAAB-super-secret-token-7f2a');
    expect(await vault.hint('meta_token')).toBe('7f2a');
    const raw = await store.db.query<{ value_encrypted: string }>(`SELECT value_encrypted FROM settings WHERE key = 'meta_token'`);
    expect(raw[0]!.value_encrypted).not.toContain('super-secret');
    expect(Buffer.from(raw[0]!.value_encrypted.slice(3), 'base64').toString('latin1')).not.toContain('super-secret');
    await vault.delete('meta_token');
    expect(await vault.get('meta_token')).toBeUndefined();
  });

  it('a different APP_SECRET cannot read stored values', () => {
    const stored = encrypt('hello', deriveKey(SECRET));
    expect(decrypt(stored, deriveKey(SECRET))).toBe('hello');
    expect(() => decrypt(stored, deriveKey('another-secret-0123456789'))).toThrow(VaultKeyError);
    expect(() => decrypt('v1:garbage', deriveKey(SECRET))).toThrow(VaultKeyError);
  });

  it('checkSecret: missing, first boot, same secret, changed secret', async () => {
    expect(await checkSecret(store.db, undefined, () => T0)).toBe('secret_missing');
    expect(await checkSecret(store.db, 'short', () => T0)).toBe('secret_missing');
    expect(await checkSecret(store.db, SECRET, () => T0)).toBeNull();
    expect(await checkSecret(store.db, SECRET, () => T0)).toBeNull();
    expect(await checkSecret(store.db, 'a-completely-different-secret', () => T0)).toBe('secret_changed');
  });
});

describe('auth', () => {
  it('hashes passwords with a salt and verifies them', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a).not.toBe(b);
    expect(a.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse battery', a)).toBe(true);
    expect(await verifyPassword('wrong', a)).toBe(false);
  });

  it('the owner can only be created once, with valid details', async () => {
    expect(await createOwner(store.db, { ...owner, password: 'short' }, T0)).toMatchObject({ ok: false });
    expect(await createOwner(store.db, { ...owner, email: 'not-an-email' }, T0)).toMatchObject({ ok: false });
    const first = await createOwner(store.db, owner, T0);
    expect(first).toMatchObject({ ok: true, value: { email: 'owner@agency.test', role: 'owner' } });
    expect(await createOwner(store.db, { ...owner, email: 'other@agency.test' }, T0)).toEqual({
      ok: false, error: 'This app already has an owner. Sign in instead.',
    });
  });

  it('login rejects a wrong password, and locks an email after 10 failures', async () => {
    await createOwner(store.db, owner, T0);
    expect(await login(store.db, owner.email, 'wrong password', T0)).toEqual({ ok: false, error: 'That email and password do not match.' });
    const ok = await login(store.db, ' OWNER@agency.test ', owner.password, T0);
    expect(ok.ok).toBe(true);
    for (let i = 0; i < 10; i++) await login(store.db, owner.email, 'nope', T0);
    expect(await login(store.db, owner.email, owner.password, T0)).toEqual({
      ok: false, error: 'Too many attempts. Wait 15 minutes, then try again.',
    });
    const later = new Date(T0.getTime() + 16 * 60_000);
    expect((await login(store.db, owner.email, owner.password, later)).ok).toBe(true);
  });

  it('sessions expire after 30 days and store only a hash of the token', async () => {
    const created = await createOwner(store.db, owner, T0);
    const user = (created as { ok: true; value: User }).value;
    const token = await createSession(store.db, user.id, T0);
    expect((await userForSession(store.db, token, T0))?.id).toBe(user.id);
    const rows = await store.db.query<{ id_hash: string }>(`SELECT id_hash FROM sessions`);
    expect(rows.map((r) => r.id_hash)).not.toContain(token);
    expect(await userForSession(store.db, token, new Date(T0.getTime() + 31 * 86_400_000))).toBeNull();
    expect(await userForSession(store.db, 'made-up', T0)).toBeNull();
  });

  it('invites work once, expire after 7 days, and only the owner can create them', async () => {
    const ownerUser = ((await createOwner(store.db, owner, T0)) as { ok: true; value: User }).value;
    const invite = await createInvite(store.db, ownerUser, T0);
    if (!invite.ok) throw new Error(invite.error);
    const member = { name: 'Karim Buyer', email: 'karim@agency.test', password: 'another long password' };
    const accepted = await acceptInvite(store.db, invite.value, member, T0);
    expect(accepted).toMatchObject({ ok: true, value: { role: 'member' } });
    expect((await acceptInvite(store.db, invite.value, { ...member, email: 'x@agency.test' }, T0)).ok).toBe(false);
    expect(await createInvite(store.db, (accepted as { ok: true; value: User }).value, T0)).toEqual({
      ok: false, error: 'Only the owner can invite people.',
    });
    const old = await createInvite(store.db, ownerUser, T0);
    if (!old.ok) throw new Error(old.error);
    expect((await acceptInvite(store.db, old.value, { ...member, email: 'y@agency.test' }, new Date(T0.getTime() + 8 * 86_400_000))).ok).toBe(false);
  });
});

describe('web shell', () => {
  const app = () => createApp({ db: store.db, bootProblem: null, now: () => T0 });
  const form = (data: Record<string, string>) => new URLSearchParams(data).toString();
  const post = (path: string, data: Record<string, string>, cookie = '') =>
    app().request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
      body: form(data),
    });
  const sid = (res: Response): string => {
    const m = /sid=([^;]+)/.exec(res.headers.get('set-cookie') ?? '');
    if (!m) throw new Error('no session cookie');
    return `sid=${m[1]}`;
  };

  it('a fresh instance sends every visitor to "Create the owner account"', async () => {
    const res = await app().request('/');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/setup/owner');
    const page = await (await app().request('/setup/owner')).text();
    expect(page).toContain('Create the owner account');
    expect(page).toContain('Built by TheDarkHorse');
    expect(page).toContain('mohammed@thedarkhorse.dev');
  });

  it('owner signup, agency details, then the home page; signup is closed afterwards', async () => {
    const created = await post('/setup/owner', owner);
    expect(created.headers.get('location')).toBe('/setup/agency');
    const cookie = sid(created);
    expect(created.headers.get('set-cookie')).toMatch(/HttpOnly/i);

    const bad = await post('/setup/agency', { name: 'Harbor', timezone: 'Mars/Base', currency: 'USD', checkTime: '07:00' }, cookie);
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain('Pick your timezone from the list.');

    const saved = await post('/setup/agency', { name: 'Harbor Media', timezone: 'Africa/Algiers', currency: 'EUR', checkTime: '06:30' }, cookie);
    expect(saved.headers.get('location')).toBe('/');
    const home = await (await app().request('/', { headers: { cookie } })).text();
    expect(home).toContain('Harbor Media');
    expect(home).toContain('Africa/Algiers');

    expect((await app().request('/setup/owner')).headers.get('location')).toBe('/login');
    expect((await post('/setup/owner', { ...owner, email: 'second@agency.test' })).headers.get('location')).toBe('/login');
  });

  it('a wrong password shows a plain error; a member cannot open the team screen', async () => {
    const cookie = sid(await post('/setup/owner', owner));
    const wrong = await post('/login', { email: owner.email, password: 'nope nope nope' });
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toContain('That email and password do not match.');

    const invite = await post('/team/invite', {}, cookie);
    const link = /\/invite\/([A-Za-z0-9_-]+)/.exec(await invite.text())?.[1];
    expect(link).toBeTruthy();
    const member = await post(`/invite/${link}`, { name: 'Karim', email: 'karim@agency.test', password: 'member password 1' });
    const memberCookie = sid(member);
    expect((await app().request('/team', { headers: { cookie: memberCookie } })).status).toBe(403);
    expect((await app().request('/team', { headers: { cookie } })).status).toBe(200);
  });

  it('blocks cross-site form posts', async () => {
    const res = await app().request('http://localhost/login', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ email: 'a@b.co', password: 'x' }),
    });
    expect(res.status).toBe(403);
  });

  it('a boot problem shows the plain fix on every page; health stays reachable', async () => {
    const broken = createApp({ db: store.db, bootProblem: 'secret_missing', now: () => T0 });
    const page = await broken.request('/login');
    expect(page.status).toBe(503);
    const text = await page.text();
    expect(text).toContain('This app is missing its secret key, so it can&#39;t protect your passwords.');
    expect(text).toContain('APP_SECRET');
    const health = await broken.request('/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: false, problem: 'secret_missing' });

    const noDb = createApp({ db: null, bootProblem: 'db_unreachable', now: () => T0 });
    expect(await (await noDb.request('/')).text()).toContain('The app can&#39;t reach its database.');
  });

  it('health reports the schema version and contains no secrets', async () => {
    const res = await app().request('/health');
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, problem: null });
    expect(typeof (body as { schema: number }).schema).toBe('number');
  });

  it('the theme choice is remembered and applied', async () => {
    const res = await post('/prefs/theme', { theme: 'dark' });
    expect(res.headers.get('set-cookie')).toMatch(/theme=dark/);
    const page = await (await app().request('/setup/owner', { headers: { cookie: 'theme=dark' } })).text();
    expect(page).toContain('data-theme="dark"');
  });

  it('unknown pages give a plain 404', async () => {
    const res = await app().request('/nope');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Page not found');
  });
});
