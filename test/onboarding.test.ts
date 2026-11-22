// Phase 11 gate: spec 03 tests 1–8, resume without duplicates after a forced failure, the Tally
// webhook, and the Drive and ClickUp connection checks.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordTest, updateDetails } from '../src/connections/store.js';
import { testClickUp } from '../src/outputs/clickup.js';
import { driveIdFromLink, mapDriveError } from '../src/outputs/drive.js';
import { parseTally } from '../src/onboarding/intake.js';
import {
  cancelOnboarding, confirmDuplicate, getOnboarding, KEYS, retryOnboarding, startOnboarding, type IntakeInput, type OnboardingDeps,
} from '../src/onboarding/run.js';
import { clientSlug, companyDomain } from '../src/onboarding/slug.js';
import { saveMainAgency } from '../src/web/agency.js';
import { createApp } from '../src/web/app.js';
import { acceptInvite, createInvite, createOwner, resetLoginLimits, type User } from '../src/web/auth.js';
import { createVault } from '../src/web/vault.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { KEYS as REPORT_KEYS } from '../src/reporting/run.js';
import { closeStore, emptyStore } from './runner-helpers.js';
import { makeWorld, type World } from './onboarding-world.js';

const SECRET = 'test-app-secret-0123456789abcdef';
const T0 = new Date('2026-11-16T09:00:00.000Z');

let store: PostgresStore;
let world: World;
let clock: Date;

const intake = (over: Partial<IntakeInput> = {}): IntakeInput => ({
  clientName: 'Bright Dental Group, LLC', contactName: 'Dr Lee', contactEmail: 'dr.lee@brightdental.test',
  services: ['Meta Ads'], accountManagerEmail: 'maya@agency.test', teamEmails: ['karim@agency.test'],
  startDate: '2026-11-20', notes: 'Prefers calls on Tuesdays.', ...over,
});

const deps = (over: Partial<OnboardingDeps> = {}): OnboardingDeps => ({
  db: store.db, vault: createVault(store.db, SECRET, () => clock), fetch: world.fetch, now: () => clock, mail: world.mail,
  sleep: async () => {}, ...over,
});

async function connectEverything(): Promise<void> {
  const v = createVault(store.db, SECRET, () => clock);
  await v.set(KEYS.googleKey, world.keyFile);
  await recordTest(store.db, 'drive', { ok: true, summary: 'Shared drive' }, clock);
  await updateDetails(store.db, 'drive', { driveId: 'DRIVE1234567' });
  await v.set(KEYS.clickupToken, 'pk_test_token');
  await recordTest(store.db, 'clickup', { ok: true, summary: 'ok' }, clock);
  await updateDetails(store.db, 'clickup', { teamId: 'T1', spaceId: 'S1', spaceName: 'Clients' });
  await v.set(KEYS.slackBotToken, 'xoxb-test');
  await recordTest(store.db, 'slack', { ok: true, summary: 'ok' }, clock);
  await updateDetails(store.db, 'slack', { channelId: 'CDIGEST', channelName: 'digest' });
  await v.set(REPORT_KEYS.smtpConfig, JSON.stringify({ host: 'smtp.test', port: 465, user: 'hello@harbor.test', fromName: 'Harbor' }));
  await v.set(REPORT_KEYS.smtpPassword, 'pw');
  await store.db.query(`UPDATE agency SET kickoff_url = 'https://cal.test/harbor/kickoff' WHERE id = 'main'`);
}

beforeEach(async () => {
  resetLoginLimits();
  store = await emptyStore();
  world = makeWorld();
  clock = T0;
  await createOwner(store.db, { name: 'Maya', email: 'maya@agency.test', password: 'long enough password' }, T0);
  await saveMainAgency(store.db, { name: 'Harbor & Pine', timezone: 'UTC', currency: 'USD', checkTime: '07:00' });
});
afterEach(() => closeStore(store));

describe('spec 03 test 1: happy path', () => {
  it('one submission creates the folder tree, list with tasks, channel, welcome email and summary', async () => {
    await connectEverything();
    const started = performance.now();
    const r = await startOnboarding(deps(), intake());
    expect(performance.now() - started).toBeLessThan(5 * 60_000); // test 8: timing
    if (!r.ok) throw new Error('expected ok');
    const o = r.onboarding;
    expect(o.status).toBe('done');
    expect(o.steps.map((s) => [s.step, s.status])).toEqual([['drive', 'done'], ['board', 'done'], ['slack', 'done'], ['email', 'done'], ['summary', 'done']]);

    // Drive: the client folder at the root of the Shared drive, subfolders inside it ("Ads/Meta" is two levels).
    const root = world.folders.find((f) => f.parent === 'DRIVE1234567')!;
    expect(root.name).toBe('Bright Dental Group, LLC');
    expect(world.folders.filter((f) => f.parent === root.id).map((f) => f.name).sort()).toEqual(['Ads', 'Assets', 'Contracts', 'Meeting notes', 'Reports']);
    expect(o.steps[0]!.externalUrl).toBe(`https://drive.google.com/drive/folders/${root.id}`);

    // ClickUp: one list, base + Meta tasks, due dates offset from the start date.
    expect(world.lists.map((l) => l.name)).toEqual(['Bright Dental Group, LLC']);
    const tasks = world.tasks.get(world.lists[0]!.id)!;
    expect(tasks.map((t) => t.name)).toEqual(expect.arrayContaining(['Kickoff call', 'Launch first Meta campaigns']));
    expect(tasks.find((t) => t.name === 'Kickoff call')!.due_date).toBe(Date.UTC(2026, 10, 22, 12));
    expect(o.steps[1]!.detail).toBe(`${tasks.length} tasks, first due Nov 22`);

    // Slack: client-<slug>, the manager and team invited, notes and links pinned.
    const ch = world.channels[0]!;
    expect(ch.name).toBe('client-bright-dental-group');
    expect(ch.members).toEqual(['U_MAYA', 'U_KARIM']);
    expect(ch.pinned).toHaveLength(1);
    expect(world.posts.find((p) => p.channel === ch.id)!.text).toContain('Prefers calls on Tuesdays.');

    // Welcome email: from the account manager, the Meta checklist, the kickoff link.
    expect(world.mails).toHaveLength(1);
    expect(world.mails[0]).toMatchObject({ to: 'dr.lee@brightdental.test', from: '"Maya" <hello@harbor.test>', replyTo: 'maya@agency.test' });
    expect(world.mails[0]!.text).toContain('Add our agency as a partner in Meta Business Manager');
    expect(world.mails[0]!.text).toContain('https://cal.test/harbor/kickoff');

    // Summary to the account manager.
    const summary = world.posts.find((p) => p.channel === 'U_MAYA')!.text;
    expect(summary).toMatch(/^Onboarding complete · Bright Dental Group, LLC · \d+ s/);
    expect(summary).toContain('Done: Slack channel · #client-bright-dental-group');
    expect(summary).toContain('Waiting on client: 2 access items');

    // The client exists in the app.
    expect((await store.db.query(`SELECT id, slug FROM clients`))).toEqual([{ id: 'client:bright-dental-group', slug: 'bright-dental-group' }]);
  });

  it('with nothing connected, every step is skipped with the reason, and the client is still recorded', async () => {
    const r = await startOnboarding(deps(), intake());
    if (!r.ok) throw new Error('expected ok');
    expect(r.onboarding.status).toBe('done');
    expect(r.onboarding.steps.map((s) => s.status)).toEqual(['skipped', 'skipped', 'skipped', 'skipped', 'skipped']);
    expect(r.onboarding.steps[0]!.detail).toBe('Google Drive isn’t connected (Setup, then Google Drive).');
    expect(world.calls).toEqual([]);
  });
});

describe('spec 03 test 2: messy names make valid slugs', () => {
  it.each([
    ['Bright Dental Group, LLC', 'bright-dental-group'],
    ['  Trailing  Spaces  ', 'trailing-spaces'],
    ['Café Crème Brûlée', 'cafe-creme-brulee'],
    ['Émile & Fils SARL', 'emile-and-fils'],
    ['Acme Holdings Pty Ltd', 'acme-holdings'],
    ["O'Brien's Pub", 'o-brien-s-pub'],
    ['100% Pure Juice Co.', '100-pure-juice-co'],
    ['Ledger & Co', 'ledger-and-co'],
    ['北京公司', 'client'],
    ['The Extraordinarily Long Named Dental Practice of North Westshire', 'the-extraordinarily-long-named-dental-pr'],
  ])('%s → %s', (name, slug) => {
    const s = clientSlug(name);
    expect(s).toBe(slug);
    expect(s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(s.length).toBeLessThanOrEqual(40);
  });

  it('ignores free email providers for the duplicate check', () => {
    expect(companyDomain('dr.lee@brightdental.test')).toBe('brightdental.test');
    expect(companyDomain('someone@gmail.com')).toBeNull();
  });
});

describe('spec 03 test 3: duplicates', () => {
  it('the same client twice stops and asks; Continue creates with -2 names, Cancel creates nothing', async () => {
    await connectEverything();
    await startOnboarding(deps(), intake());
    const before = world.calls.length;
    const second = await startOnboarding(deps(), intake({ contactEmail: 'office@brightdental.test' }));
    if (!second.ok) throw new Error('expected ok');
    expect(second.onboarding).toMatchObject({ status: 'needs_confirmation', duplicateOf: 'Bright Dental Group, LLC' });
    const prompt = world.posts.at(-1)!;
    expect(prompt).toMatchObject({ channel: 'U_MAYA' });
    expect(JSON.stringify(prompt.blocks)).toContain(`onbgo:${second.onboarding.id}`);
    expect(world.calls.slice(before).every((u) => u.includes('slack.com'))).toBe(true); // only the question was sent

    const done = await confirmDuplicate(deps(), second.onboarding.id);
    expect(done!.status).toBe('done');
    expect(world.channels.map((c) => c.name)).toEqual(['client-bright-dental-group', 'client-bright-dental-group-2']);
    expect((await store.db.query<{ slug: string }>(`SELECT slug FROM clients ORDER BY slug`)).map((r) => r.slug)).toEqual(['bright-dental-group', 'bright-dental-group-2']);

    const third = await startOnboarding(deps(), intake());
    if (!third.ok) throw new Error('expected ok');
    const calls = world.calls.length;
    expect((await cancelOnboarding(deps(), third.onboarding.id))!.status).toBe('cancelled');
    expect(world.calls.length).toBe(calls);
  });
});

describe('spec 03 test 4 and gate 2: a failure mid-run, then Retry, never duplicates', () => {
  it('board fails after its retries: folder and channel exist once; Retry finishes the board without a second folder or channel', async () => {
    await connectEverything();
    world.failNext('api.clickup.com', 3); // every attempt of the board step fails
    const r = await startOnboarding(deps(), intake());
    if (!r.ok) throw new Error('expected ok');
    expect(r.onboarding.status).toBe('partial');
    const board = r.onboarding.steps.find((s) => s.step === 'board')!;
    expect(board).toMatchObject({ status: 'failed', attempts: 3 });
    expect(world.posts.find((p) => p.channel === 'U_MAYA')!.text).toMatch(/^Onboarding needs attention/);

    const again = await retryOnboarding(deps(), r.onboarding.id);
    expect(again!.status).toBe('done');
    expect(world.folders.filter((f) => f.parent === 'DRIVE1234567')).toHaveLength(1);
    expect(world.channels).toHaveLength(1);
    expect(world.lists).toHaveLength(1);
    expect(world.mails).toHaveLength(1);
    expect(world.posts.filter((p) => p.channel === 'U_MAYA').at(-1)!.text).toMatch(/^Onboarding complete/);
  });

  it('a failure after the list was made, halfway through the tasks: Retry adds only the missing tasks', async () => {
    await connectEverything();
    const r = await startOnboarding(deps({
      adapters: {}, // real steps
    }), intake({ services: ['Meta Ads', 'Google Ads'] }));
    if (!r.ok) throw new Error('expected ok');
    const full = world.tasks.get(world.lists[0]!.id)!.length;
    // Same client again under a new id, with task creation failing after 2 tasks.
    world.tasks.set(world.lists[0]!.id, world.tasks.get(world.lists[0]!.id)!.slice(0, 2));
    await store.db.query(`UPDATE onboarding_steps SET status = 'failed' WHERE step = 'board'`);
    await store.db.query(`UPDATE onboardings SET status = 'partial'`);
    await retryOnboarding(deps(), r.onboarding.id);
    expect(world.lists).toHaveLength(1);
    expect(world.tasks.get(world.lists[0]!.id)!.length).toBe(full);
    expect(new Set(world.tasks.get(world.lists[0]!.id)!.map((t) => t.name)).size).toBe(full);
  });

  it('a crash after Drive made the folder but before the step was recorded: Retry finds the folder instead of making another', async () => {
    await connectEverything();
    world.failNext('/drive/v3/files?supportsAllDrives=true&fields=id', 0);
    // Simulate: folder already exists from a crashed run.
    world.folders.push({ id: 'fldOLD', name: 'Bright Dental Group, LLC', parent: 'DRIVE1234567' });
    const r = await startOnboarding(deps(), intake());
    if (!r.ok) throw new Error('expected ok');
    expect(world.folders.filter((f) => f.parent === 'DRIVE1234567')).toHaveLength(1);
    expect(r.onboarding.steps[0]!.externalId).toBe('fldOLD');
  });
});

describe('spec 03 test 5: a missing field creates nothing', () => {
  it('no contact email: problems are named, no onboarding, no client, no calls', async () => {
    await connectEverything();
    const r = await startOnboarding(deps(), intake({ contactEmail: '' }));
    expect(r).toEqual({ ok: false, problems: { contactEmail: 'Enter the contact’s email, like name@client.com.' } });
    expect(await startOnboarding(deps(), intake({ services: [], startDate: 'soon', accountManagerEmail: 'nobody@x.test' }))).toMatchObject({
      ok: false, problems: { services: 'Pick at least one service.', startDate: 'Pick the start date.', accountManagerEmail: 'Pick the account manager from your team.' },
    });
    expect((await store.db.query(`SELECT 1 FROM onboardings`)).length).toBe(0);
    expect((await store.db.query(`SELECT 1 FROM clients`)).length).toBe(0);
    expect(world.calls).toEqual([]);
  });
});

describe('spec 03 test 6: service templates', () => {
  it('Meta Ads and Google Ads selections produce different task lists and checklists', async () => {
    await connectEverything();
    await startOnboarding(deps(), intake({ clientName: 'Meta Client', contactEmail: 'a@meta-client.test' }));
    await startOnboarding(deps(), intake({ clientName: 'Google Client', contactEmail: 'a@google-client.test', services: ['Google Ads'] }));
    const names = (list: string) => world.tasks.get(world.lists.find((l) => l.name === list)!.id)!.map((t) => t.name);
    expect(names('Meta Client')).toContain('Launch first Meta campaigns');
    expect(names('Meta Client')).not.toContain('Launch first Google campaigns');
    expect(names('Google Client')).toContain('Launch first Google campaigns');
    expect(names('Google Client')).not.toContain('Launch first Meta campaigns');
    expect(world.mails[1]!.text).toContain('Accept our manager account link request in Google Ads');
  });
});

describe('spec 03 test 7: an unknown team member', () => {
  it('the channel is still created and the summary lists who was not invited', async () => {
    await connectEverything();
    const r = await startOnboarding(deps(), intake({ teamEmails: ['karim@agency.test', 'ghost@agency.test'] }));
    if (!r.ok) throw new Error('expected ok');
    expect(r.onboarding.status).toBe('done');
    expect(world.channels[0]!.members).toEqual(['U_MAYA', 'U_KARIM']);
    expect(r.onboarding.steps[2]!.detail).toBe('#client-bright-dental-group. Not invited (not in Slack): ghost@agency.test');
    expect(world.posts.find((p) => p.channel === 'U_MAYA')!.text).toContain('Not invited (not in Slack): ghost@agency.test');
  });
});

describe('Tally webhook', () => {
  const tally = (eventId: string) => ({
    eventId,
    data: { fields: [
      { label: 'Client name', type: 'INPUT_TEXT', value: 'Nova Analytics Inc.' },
      { label: 'Contact name', type: 'INPUT_TEXT', value: 'Sam' },
      { label: 'Contact email', type: 'INPUT_EMAIL', value: 'sam@nova.test' },
      { label: 'Services', type: 'CHECKBOXES', value: ['o1'], options: [{ id: 'o1', text: 'Google Ads' }, { id: 'o2', text: 'Meta Ads' }] },
      { label: 'Account manager', type: 'INPUT_TEXT', value: 'Maya' },
      { label: 'Start date', type: 'INPUT_DATE', value: '2026-12-01' },
    ] },
  });

  it('maps fields by label, including option ids and the manager by name', () => {
    const { input, eventId } = parseTally(tally('ev1'), [{ name: 'Maya', email: 'maya@agency.test' }]);
    expect(eventId).toBe('ev1');
    expect(input).toMatchObject({ clientName: 'Nova Analytics Inc.', contactEmail: 'sam@nova.test', services: ['Google Ads'], accountManagerEmail: 'maya@agency.test', startDate: '2026-12-01' });
  });

  it('a wrong address is rejected; the same event delivered twice starts one onboarding', async () => {
    const app = createApp({ db: store.db, bootProblem: null, now: () => clock, appSecret: SECRET, fetch: world.fetch, mail: world.mail, sleep: async () => {} });
    await createVault(store.db, SECRET, () => clock).set(KEYS.intakeSecret, 'hook-secret-123456');
    const post = (secret: string, body: unknown) => app.request(`/hooks/intake/${secret}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post('nope', tally('ev1'))).status).toBe(404);
    const first = await (await post('hook-secret-123456', tally('ev1'))).json() as { ok: boolean; id: string; existing: boolean };
    const again = await (await post('hook-secret-123456', tally('ev1'))).json() as { ok: boolean; id: string; existing: boolean };
    expect(first).toMatchObject({ ok: true, existing: false });
    expect(again).toMatchObject({ ok: true, id: first.id, existing: true });
    expect((await store.db.query(`SELECT 1 FROM onboardings`)).length).toBe(1);
    const missing = await post('hook-secret-123456', { eventId: 'ev2', data: { fields: [] } });
    expect(missing.status).toBe(400);
  });
});

describe('screens', () => {
  it('the form starts an onboarding, the status page shows Retry after a failure, and members can use it', async () => {
    await connectEverything();
    world.failNext('api.clickup.com', 3);
    const app = createApp({ db: store.db, bootProblem: null, now: () => clock, appSecret: SECRET, fetch: world.fetch, mail: world.mail, sleep: async () => {} });
    const owner = (await store.db.query<{ id: string; email: string; name: string; role: 'owner'; theme: 'system' }>(`SELECT id, email, name, role, theme FROM users`))[0]! as User;
    const inv = await createInvite(store.db, owner, clock);
    if (!inv.ok) throw new Error(inv.error);
    await acceptInvite(store.db, inv.value, { name: 'Karim', email: 'karim@agency.test', password: 'member password 12' }, clock);
    const login = await app.request('/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email: 'karim@agency.test', password: 'member password 12' }).toString() });
    const cookie = `sid=${/sid=([^;]+)/.exec(login.headers.get('set-cookie')!)![1]}`;
    const form = new URLSearchParams({ clientName: 'Peak Gyms', contactName: 'Jo', contactEmail: 'jo@peakgyms.test', accountManagerEmail: 'maya@agency.test', startDate: '2026-11-20', teamEmails: '', notes: '' });
    form.append('services', 'Meta Ads');
    const res = await app.request('/onboarding/new', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, body: form.toString() });
    const url = res.headers.get('location')!;
    expect(url).toMatch(/^\/onboarding\/[a-f0-9]{12}$/);
    const page = await (await app.request(url, { headers: { cookie } })).text();
    expect(page).toContain('Needs attention');
    expect(page).toContain('Retry');
    const retried = await (await app.request(`${url}/retry`, { method: 'POST', headers: { cookie } })).text();
    expect(retried).toContain('Done. Every step is finished.');
    expect((await app.request('/onboarding/templates', { headers: { cookie } })).status).toBe(403);
  });

  it('a bad form shows each problem and creates nothing', async () => {
    const app = createApp({ db: store.db, bootProblem: null, now: () => clock, appSecret: SECRET, fetch: world.fetch });
    const login = await app.request('/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email: 'maya@agency.test', password: 'long enough password' }).toString() });
    const cookie = `sid=${/sid=([^;]+)/.exec(login.headers.get('set-cookie')!)![1]}`;
    const res = await app.request('/onboarding/new', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ clientName: 'X', contactName: '', contactEmail: 'bad', accountManagerEmail: 'maya@agency.test', startDate: '' }).toString() });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('Nothing was created.');
    expect(html).toContain('Pick at least one service.');
    expect((await store.db.query(`SELECT 1 FROM onboardings`)).length).toBe(0);
  });
});

describe('Drive and ClickUp connection checks', () => {
  it('reads Drive links and maps storage and access errors', () => {
    expect(driveIdFromLink('https://drive.google.com/drive/folders/0ABCdefGHIjkl123?usp=sharing')).toBe('0ABCdefGHIjkl123');
    expect(driveIdFromLink('not a link')).toBeNull();
    expect(mapDriveError(403, { error: { message: 'Service Accounts do not have storage quota.', errors: [{ reason: 'storageQuotaExceeded' }] } })).toMatchObject({ code: 'drive_not_shared_drive' });
    expect(mapDriveError(403, { error: { errors: [{ reason: 'insufficientFilePermissions' }] } })).toMatchObject({ code: 'drive_no_access' });
    expect(mapDriveError(403, { error: { message: 'Google Drive API has not been used in project 1' } })).toMatchObject({ code: 'google_api_disabled' });
  });

  it('ClickUp: a good token lists Spaces; a bad one gets the plain fix', async () => {
    expect(await testClickUp('pk_test_token', world.fetch)).toMatchObject({ ok: true, summary: 'Connected. Found 1 Space: Clients.' });
    expect(await testClickUp('pk_wrong', world.fetch)).toMatchObject({ ok: false, code: 'clickup_invalid_token' });
    expect(await testClickUp('not-a-token', world.fetch)).toMatchObject({ ok: false, code: 'clickup_invalid_token' });
  });

  it('getOnboarding returns null for an unknown id', async () => {
    expect(await getOnboarding(store.db, 'nope')).toBeNull();
  });
});
