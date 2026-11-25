// Routes for setup, connections, sample data and the watcher digest.
import type { Context, Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { getConnection, listConnections, recordTest, updateDetails, type ConnectionRecord } from '../connections/store.js';
import { safeTest, type ConnectionKind, type FetchLike, type TestResult } from '../connections/types.js';
import { testMeta } from '../connectors/meta.js';
import { digestForRun } from '../digest/load.js';
import { listSlackChannels, slackManifestUrl, testSlackPost, testSlackToken, validateSigningSecret, type SlackChannel } from '../outputs/slack.js';
import { createPostgresStore } from '../store/postgres.js';
import type { Db } from '../store/db.js';
import { getMainAgency } from './agency.js';
import { retestReportingConnection } from '../reporting/connections.js';
import { retestOnboardingConnection } from '../onboarding/connections.js';
import { listActiveConfigs } from '../reporting/run.js';
import type { TransportFactory } from '../outputs/email.js';
import { googleAdsStatus } from '../connectors/google-ads.js';
import { localTime } from '../domain/localtime.js';
import { listLiveClients } from '../store/live.js';
import type { User } from './auth.js';
import { DigestView } from './digest-view.js';
import { loadSparks } from './sparks.js';
import { hasSample, loadSample, removeSample, SAMPLE_AGENCY_ID } from './sample.js';
import { ConnectionsPage, MetaStepPage, SetupOverview, SlackStepPage } from './setup-pages.js';
import { createVault } from './vault.js';

export const SECRET_KEYS = {
  metaToken: 'meta_ads.token',
  slackBotToken: 'slack.bot_token',
  slackSigningSecret: 'slack.signing_secret',
} as const;

type Env = { Variables: { user: User | null; theme: 'system' | 'light' | 'dark' } };
type Render = (c: Context<Env>, title: string, body: Child, opts?: { status?: number; current?: string; narrow?: boolean }) => Response | Promise<Response>;

export interface ToolRouteContext {
  db: Db;
  appSecret: string;
  now: () => Date;
  fetch: FetchLike;
  render: Render;
  requireOwner: (c: Context<Env>) => Promise<Response | null>;
  field: (body: Record<string, unknown>, name: string) => string;
  origin: (c: Context<Env>) => string;
  mail?: TransportFactory;
}

const log = (action: string, raw?: string) => {
  if (raw) console.error(`[connections] ${action} failed: ${raw}`);
};

export function registerToolRoutes(app: Hono<Env>, ctx: ToolRouteContext): void {
  const { db, now, render, requireOwner, field } = ctx;
  const store = createPostgresStore(db);
  const vault = () => createVault(db, ctx.appSecret, now);

  const records = async (): Promise<Record<ConnectionKind, ConnectionRecord | null>> => ({
    meta_ads: await getConnection(db, 'meta_ads'),
    google_ads_script: await getConnection(db, 'google_ads_script'),
    csv: await getConnection(db, 'csv'),
    slack: await getConnection(db, 'slack'),
    smtp: await getConnection(db, 'smtp'),
    ai: await getConnection(db, 'ai'),
    google: await getConnection(db, 'google'),
    drive: await getConnection(db, 'drive'),
    clickup: await getConnection(db, 'clickup'),
  });

  // ---------- Setup overview ----------
  app.get('/setup', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const r = await records();
    return render(c, 'Setup', <SetupOverview meta={r.meta_ads} gads={r.google_ads_script} csv={r.csv} slack={r.slack} smtp={r.smtp} ai={r.ai} google={r.google} drive={r.drive} clickup={r.clickup}
      activeReports={(await listActiveConfigs(db)).length} sampleLoaded={await hasSample(store)} watchedClients={(await listLiveClients(db, { watchedOnly: true })).length} />, { current: '/setup' });
  });

  // ---------- Meta ----------
  const metaPage = async (c: Context<Env>, result?: TestResult | null, status = 200) =>
    render(c, 'Connect Meta Ads',
      <MetaStepPage record={await getConnection(db, 'meta_ads')} hint={await vault().hint(SECRET_KEYS.metaToken)} result={result} />,
      { current: '/setup', status });

  const runMetaTest = async (token: string): Promise<TestResult> => {
    const { result, raw } = await safeTest('testing Meta Ads', () => testMeta(token, ctx.fetch));
    log('Meta test', raw);
    await recordTest(db, 'meta_ads', result, now());
    return result;
  };

  app.get('/setup/meta', async (c) => (await requireOwner(c)) ?? metaPage(c));

  app.post('/setup/meta', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const typed = field(await c.req.parseBody(), 'token').trim();
    const token = typed || (await vault().get(SECRET_KEYS.metaToken)) || '';
    if (!token) return metaPage(c, { ok: false, code: 'meta_token_invalid', message: 'Paste the token first.', fix: 'Follow steps 1 to 4, then paste the token in the box.' }, 400);
    const result = await runMetaTest(token);
    if (typed && result.ok) await vault().set(SECRET_KEYS.metaToken, typed);
    if (typed && !result.ok && !(await vault().get(SECRET_KEYS.metaToken))) await vault().set(SECRET_KEYS.metaToken, typed);
    return metaPage(c, result, result.ok ? 200 : 400);
  });

  // ---------- Slack ----------
  const slackPage = async (
    c: Context<Env>, opts: { result?: TestResult | null; channels?: SlackChannel[] | null; status?: number } = {},
  ) => {
    const record = await getConnection(db, 'slack');
    return render(c, 'Connect Slack',
      <SlackStepPage
        record={record}
        manifestUrl={slackManifestUrl(ctx.origin(c))}
        tokenHint={await vault().hint(SECRET_KEYS.slackBotToken)}
        secretHint={await vault().hint(SECRET_KEYS.slackSigningSecret)}
        result={opts.result}
        channels={opts.channels}
        selectedChannel={record?.details.channelId as string | undefined}
      />,
      { current: '/setup', status: opts.status ?? 200 });
  };

  const channelsFor = async (token: string): Promise<SlackChannel[] | TestResult> => {
    const { result, raw } = await safeTest('listing Slack channels', async () => {
      const list = await listSlackChannels(token, ctx.fetch);
      return Array.isArray(list) ? { ok: true, summary: '', details: { channels: list } } : list;
    });
    log('Slack channel list', raw);
    return result.ok ? (result.details!.channels as SlackChannel[]) : result;
  };

  app.get('/setup/slack', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const token = await vault().get(SECRET_KEYS.slackBotToken);
    const channels = token ? await channelsFor(token) : null;
    return slackPage(c, { channels: Array.isArray(channels) ? channels : null });
  });

  app.post('/setup/slack', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const body = await c.req.parseBody();
    const typedToken = field(body, 'botToken').trim();
    const typedSecret = field(body, 'signingSecret').trim();
    const token = typedToken || (await vault().get(SECRET_KEYS.slackBotToken)) || '';
    const secret = typedSecret || (await vault().get(SECRET_KEYS.slackSigningSecret)) || '';

    const { result: tokenResult, raw } = await safeTest('testing Slack', () => testSlackToken(token, ctx.fetch));
    log('Slack token test', raw);
    if (!tokenResult.ok) {
      await recordTest(db, 'slack', tokenResult, now());
      return slackPage(c, { result: tokenResult, status: 400 });
    }
    const secretProblem = validateSigningSecret(secret);
    if (secretProblem) return slackPage(c, { result: secretProblem, status: 400 });

    if (typedToken) await vault().set(SECRET_KEYS.slackBotToken, typedToken);
    if (typedSecret) await vault().set(SECRET_KEYS.slackSigningSecret, typedSecret);
    await updateDetails(db, 'slack', tokenResult.details ?? {});

    const channels = await channelsFor(token);
    if (!Array.isArray(channels)) {
      await recordTest(db, 'slack', channels, now());
      return slackPage(c, { result: channels, status: 400 });
    }
    return slackPage(c, { result: { ok: true, summary: `${tokenResult.summary} Now pick the channel.` }, channels });
  });

  app.post('/setup/slack/channel', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const picked = field(await c.req.parseBody(), 'channel');
    const token = (await vault().get(SECRET_KEYS.slackBotToken)) ?? '';
    const channels = await channelsFor(token);
    if (!Array.isArray(channels)) return slackPage(c, { result: channels, status: 400 });
    const chosen = channels.find((ch) => ch.id === picked);
    if (!chosen) {
      return slackPage(c, { result: { ok: false, code: 'slack_channel_missing', message: 'Pick a channel from the list.', fix: 'Choose the channel for the morning digest, then send the test message.' }, channels, status: 400 });
    }
    const { result, raw } = await safeTest('posting the Slack test message', () => testSlackPost(token, chosen, ctx.fetch));
    log('Slack test post', raw);
    await recordTest(db, 'slack', result, now());
    return slackPage(c, { result, channels, status: result.ok ? 200 : 400 });
  });

  // ---------- Connections ----------
  app.get('/connections', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    return render(c, 'Connections', <ConnectionsPage records={await records()} />, { current: '/connections' });
  });

  app.post('/connections/:kind/test', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const kind = c.req.param('kind') as ConnectionKind;
    let result: TestResult;
    if (kind === 'meta_ads') {
      result = await runMetaTest((await vault().get(SECRET_KEYS.metaToken)) ?? '');
    } else if (kind === 'slack') {
      const botToken = (await vault().get(SECRET_KEYS.slackBotToken)) ?? '';
      const outcome = await safeTest('testing Slack', () => testSlackToken(botToken, ctx.fetch));
      log('Slack token test', outcome.raw);
      result = outcome.result;
      if (result.ok) {
        const channel = (await getConnection(db, 'slack'))?.details.channelName as string | undefined;
        result = { ...result, summary: channel ? `${result.summary} Digest channel: #${channel}.` : `${result.summary} Pick a channel to finish.` };
      }
      await recordTest(db, 'slack', result, now());
    } else if (kind === 'drive' || kind === 'clickup') {
      result = await retestOnboardingConnection({ db, vault: vault(), fetch: ctx.fetch, now }, kind);
    } else if (kind === 'smtp' || kind === 'ai' || kind === 'google') {
      result = await retestReportingConnection({ db, vault: vault(), fetch: ctx.fetch, now, ...(ctx.mail ? { mail: ctx.mail } : {}) }, kind);
    } else if (kind === 'google_ads_script') {
      const rec = await getConnection(db, 'google_ads_script');
      const agency = await getMainAgency(db);
      result = googleAdsStatus(rec?.lastSyncAt ?? null, (rec?.details.lastDataTo as string | undefined) ?? null,
        localTime(now(), agency?.timezone ?? 'UTC').date, rec?.summary ?? null);
      await recordTest(db, 'google_ads_script', result, now());
    } else {
      return c.notFound();
    }
    return render(c, 'Connections', <ConnectionsPage records={await records()} result={{ kind, result }} />, { current: '/connections' });
  });

  // ---------- Sample data ----------
  app.post('/sample/load', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    await loadSample(store, now);
    return c.redirect('/watcher/sample', 303);
  });

  app.post('/sample/remove', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    await removeSample(store);
    return c.redirect('/setup', 303);
  });

  // ---------- Watcher digest ----------
  app.get('/watcher/sample', async (c) => {
    if (!c.get('user')) return c.redirect('/login', 303);
    const run = (await hasSample(store)) ? await store.getLatestRun(SAMPLE_AGENCY_ID) : undefined;
    if (!run) return c.redirect('/watcher', 303);
    const isOwner = c.get('user')!.role === 'owner';
    return render(c, 'Sample digest',
      <div class="stack">
        <div class="row-between">
          <h1>Sample digest</h1>
          {isOwner ? <form method="post" action="/sample/remove"><button class="btn" type="submit">Remove sample data</button></form> : null}
        </div>
        <p class="muted">Harbor &amp; Pine Media is a fictional agency. Check for {run.checkDate}. Sample data.</p>
        <DigestView digest={await digestForRun(store, run, true)} sparks={await loadSparks(store, run, (await getMainAgency(db))?.currency ?? 'USD')} />
      </div>,
      { current: '/watcher' });
  });
}

/** Whether each tool has what it needs (for the home page). */
export async function toolReadiness(db: Db): Promise<{ watcher: boolean; reporting: boolean; onboarding: boolean }> {
  const all = await listConnections(db);
  const source = all.some((r) => ['meta_ads', 'google_ads_script', 'csv'].includes(r.kind) && r.status === 'ok');
  const email = all.some((r) => r.kind === 'smtp' && r.status === 'ok');
  return {
    watcher: source && (await listLiveClients(db, { watchedOnly: true })).length > 0,
    reporting: email && (await listActiveConfigs(db)).length > 0,
    onboarding: all.some((r) => ['drive', 'clickup', 'slack', 'smtp'].includes(r.kind) && r.status === 'ok'),
  };
}
