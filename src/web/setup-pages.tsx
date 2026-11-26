// Setup wizard and Connections pages. Wording follows docs/SETUP_FLOW.md: one action per line,
// links straight to the right screen, a Test on every step, and a plain message plus fix on failure.
import type { Child } from 'hono/jsx';
import type { ConnectionRecord } from '../connections/store.js';
import type { ConnectionKind, TestResult } from '../connections/types.js';
import type { MetaAdAccount } from '../connectors/meta.js';
import type { SlackChannel } from '../outputs/slack.js';
import { CONTACT_EMAIL } from './contact.js';

export const KIND_LABELS: Record<ConnectionKind, string> = {
  meta_ads: 'Meta Ads', google_ads_script: 'Google Ads', csv: 'CSV upload', slack: 'Slack',
  smtp: 'Email', ai: 'AI provider', google: 'Google (Analytics)', drive: 'Google Drive', clickup: 'ClickUp',
};
const STEP_PATH: Record<ConnectionKind, string> = {
  meta_ads: '/setup/meta', google_ads_script: '/setup/google-ads', csv: '/setup/csv', slack: '/setup/slack',
  smtp: '/setup/email', ai: '/setup/ai', google: '/setup/google', drive: '/setup/drive', clickup: '/setup/clickup',
};
/** Kinds without a live test (the last import is the status). */
const NO_TEST: ConnectionKind[] = ['csv'];

export const Status = (props: { record: ConnectionRecord | null }) => {
  const r = props.record;
  if (!r || r.status === 'untested') return <span class="status"><span class="dot" aria-hidden="true" />Not connected</span>;
  if (r.status === 'ok') return <span class="status"><span class="dot on" aria-hidden="true" />Connected</span>;
  return <span class="status"><span class="dot" aria-hidden="true" />Needs attention</span>;
};

/** The outcome of a Test: a plain confirmation, or the message and the exact fix. */
export const TestOutcome = (props: { result: TestResult | null | undefined; children?: Child }) => {
  const r = props.result;
  if (!r) return null;
  if (r.ok) {
    return (
      <div class="result-ok" role="status">
        <span class="dot on" aria-hidden="true" /> <span>{r.summary}</span>
        {props.children}
      </div>
    );
  }
  return (
    <div class="notice" role="alert">
      <strong>{r.message}</strong>
      <span>{r.fix}</span>
      {r.providerSaid ? <span>Your provider said: "{r.providerSaid}"</span> : null}
    </div>
  );
};

const Stuck = () => <p class="muted help-line">Stuck? Contact TheDarkHorse at {CONTACT_EMAIL}.</p>;

const Ext = (props: { href: string; children?: Child }) => (
  <a href={props.href} target="_blank" rel="noopener noreferrer">{props.children}</a>
);

export interface SetupOverviewProps {
  meta: ConnectionRecord | null;
  gads: ConnectionRecord | null;
  csv: ConnectionRecord | null;
  slack: ConnectionRecord | null;
  smtp: ConnectionRecord | null;
  ai: ConnectionRecord | null;
  google: ConnectionRecord | null;
  drive: ConnectionRecord | null;
  clickup: ConnectionRecord | null;
  activeReports: number;
  sampleLoaded: boolean;
  watchedClients: number;
}

export const SetupOverview = (props: SetupOverviewProps) => {
  const hasSource = [props.meta, props.gads, props.csv].some((r) => r?.status === 'ok');
  const watcherReady = hasSource && props.watchedClients > 0;
  return (
    <div class="stack">
      <div>
        <h1>Set up your tools</h1>
        <p class="lead">Each tool lists what it needs. Every step has a Test button, so you know straight away that it works.</p>
      </div>
      <section class="card stack" aria-labelledby="watcher-h">
        <div class="row-between">
          <h2 id="watcher-h">Morning watcher</h2>
          <span class="status"><span class={watcherReady ? 'dot on' : 'dot'} aria-hidden="true" />{watcherReady ? 'Ready' : 'Not set up yet'}</span>
        </div>
        <p class="muted">Checks every ad set against your rules each morning and sends one digest of what needs attention. About 10 minutes.</p>
        <ol class="steps">
          <li>
            <span><b>Add your ad data.</b> At least one of these. The app reads results only and can't change your ads.</span>
            <div class="row-between"><a href="/setup/meta">Connect Meta Ads</a><Status record={props.meta} /></div>
            <div class="row-between"><a href="/setup/google-ads">Connect Google Ads</a><Status record={props.gads} /></div>
            <div class="row-between"><a href="/setup/csv">Upload a CSV</a><Status record={props.csv} /></div>
          </li>
          <li>
            <div class="row-between"><a href="/clients">Choose clients to watch</a>
              <span class="status"><span class={props.watchedClients > 0 ? 'dot on' : 'dot'} aria-hidden="true" />{props.watchedClients > 0 ? `${props.watchedClients} watched` : 'None yet'}</span></div>
            <span class="muted">Tick the accounts and enter monthly budgets. Then check the numbers on the <a href="/rules">Rules</a> page.</span>
          </li>
          <li>
            <div class="row-between"><a href="/setup/slack">Connect Slack</a><Status record={props.slack} /></div>
            <span class="muted">Optional. Without it, the digest is shown here in the app.</span>
          </li>
        </ol>
      </section>
      <section class="card stack" aria-labelledby="reporting-h">
        <div class="row-between">
          <h2 id="reporting-h">Client reporting</h2>
          <span class="status"><span class={props.smtp?.status === 'ok' && props.activeReports > 0 ? 'dot on' : 'dot'} aria-hidden="true" />{props.smtp?.status === 'ok' && props.activeReports > 0 ? 'Ready' : 'Not set up yet'}</span>
        </div>
        <p class="muted">Drafts weekly or monthly reports from your data. You approve each one before it goes to the client. About 15 minutes.</p>
        <ol class="steps">
          <li>
            <div class="row-between"><a href="/setup/email">Connect email</a><Status record={props.smtp} /></div>
            <span class="muted">Needed to send reports to clients.</span>
          </li>
          <li>
            <div class="row-between"><a href="/setup/ai">Connect an AI provider</a><Status record={props.ai} /></div>
            <span class="muted">Optional. Writes the short summary. Without it, reports show numbers only.</span>
          </li>
          <li>
            <div class="row-between"><a href="/setup/google">Connect Google Analytics</a><Status record={props.google} /></div>
            <span class="muted">Optional. Adds sessions and conversion rate.</span>
          </li>
          <li>
            <div class="row-between"><a href="/reporting">Turn on reports per client</a>
              <span class="status"><span class={props.activeReports > 0 ? 'dot on' : 'dot'} aria-hidden="true" />{props.activeReports > 0 ? `${props.activeReports} on` : 'None yet'}</span></div>
            <span class="muted">Pick weekly or monthly, the day, and the client's email address.</span>
          </li>
        </ol>
      </section>
      <section class="card stack" aria-labelledby="onboarding-h">
        <div class="row-between">
          <h2 id="onboarding-h">Onboarding</h2>
          <span class="status"><span class={[props.drive, props.clickup, props.slack, props.smtp].some((r) => r?.status === 'ok') ? 'dot on' : 'dot'} aria-hidden="true" />{[props.drive, props.clickup, props.slack, props.smtp].some((r) => r?.status === 'ok') ? 'Ready' : 'Not set up yet'}</span>
        </div>
        <p class="muted">One form sets up a new client's folder, task list, Slack channel and welcome email. Each part works on its own: connect the ones you use. About 10 minutes.</p>
        <ol class="steps">
          <li>
            <div class="row-between"><a href="/setup/drive">Connect Google Drive</a><Status record={props.drive} /></div>
            <span class="muted">Needs the Google key and a Shared drive.</span>
          </li>
          <li>
            <div class="row-between"><a href="/setup/clickup">Connect ClickUp</a><Status record={props.clickup} /></div>
          </li>
          <li>
            <div class="row-between"><a href="/setup/slack">Slack</a><Status record={props.slack} /></div>
            <span class="muted">The same connection as the watcher. Used for client channels.</span>
          </li>
          <li>
            <div class="row-between"><a href="/setup/email">Email</a><Status record={props.smtp} /></div>
            <span class="muted">The same connection as reports. Sends the welcome email.</span>
          </li>
          <li>
            <div class="row-between"><a href="/onboarding/templates">Check the templates</a></div>
            <span class="muted">Folders, tasks and the access checklist per service. Sensible defaults are filled in.</span>
          </li>
        </ol>
      </section>
      <section class="card stack" aria-labelledby="sample-h">
        <h2 id="sample-h">Try with sample data</h2>
        <p class="muted">See the watcher working on a fictional agency first. It's labelled Sample data everywhere and never mixes with your real accounts.</p>
        {props.sampleLoaded ? (
          <div class="row-gap">
            <a class="btn" href="/watcher/sample">View the sample digest</a>
            <form method="post" action="/sample/remove"><button class="btn" type="submit">Remove sample data</button></form>
          </div>
        ) : (
          <form method="post" action="/sample/load"><button class="btn primary" type="submit">Try with sample data</button></form>
        )}
      </section>
    </div>
  );
};

export const MetaStepPage = (props: { record: ConnectionRecord | null; hint?: string; result?: TestResult | null }) => {
  const accounts = (props.record?.details.accounts as MetaAdAccount[] | undefined) ?? [];
  const result = props.result ?? (props.record?.status === 'ok'
    ? { ok: true as const, summary: props.record.summary ?? 'Connected.' } : null);
  return (
    <div class="stack">
      <p class="muted"><a href="/setup">Setup</a> · Meta Ads</p>
      <h1>Connect Meta Ads</h1>
      <p class="lead">The app reads your ad results. It can't change anything in your ad accounts. About 8 minutes.</p>
      <ol class="steps numbered">
        <li>Open <Ext href="https://developers.facebook.com/apps/creation/">Meta for Developers, Create app</Ext>. Choose <b>Other</b>, then <b>Business</b>. Name it <code>Agency automations</code>, pick your business portfolio, and create it.</li>
        <li>Open <Ext href="https://business.facebook.com/settings/system-users">Business settings, System users</Ext>. Click <b>Add</b>, name it <code>Agency automations</code>, and choose role <b>Admin</b>.</li>
        <li>With that system user selected, click <b>Assign assets</b>, then <b>Ad accounts</b>. Tick every ad account to watch and turn on <b>View performance</b>. Save.</li>
        <li>Click <b>Generate new token</b>. Choose the app from step 1, set expiry to <b>Never</b>, tick <b>ads_read</b> only, then generate.</li>
        <li>Copy the token and paste it below.</li>
      </ol>
      <form class="stack" method="post" action="/setup/meta">
        <div class="field">
          <label for="token">System user token</label>
          <input id="token" name="token" type="password" autocomplete="off" spellcheck={false}
            placeholder={props.hint ? `Saved token ending in ${props.hint}. Paste a new one to replace it.` : 'Paste the token here'} />
        </div>
        <button class="btn primary" type="submit">Save and test</button>
      </form>
      <TestOutcome result={result}>
        {result?.ok && accounts.length > 0 ? (
          <ul class="plain-list">{accounts.map((a) => <li>{a.name}</li>)}</ul>
        ) : null}
      </TestOutcome>
      {result?.ok ? <p><a class="btn" href="/setup">Back to setup</a></p> : null}
      <Stuck />
    </div>
  );
};

export interface SlackStepProps {
  record: ConnectionRecord | null;
  manifestUrl: string;
  tokenHint?: string;
  secretHint?: string;
  result?: TestResult | null;
  channels?: SlackChannel[] | null;
  selectedChannel?: string;
}

export const SlackStepPage = (props: SlackStepProps) => {
  const connected = props.record?.status === 'ok' && !!props.record.details.channelName;
  return (
    <div class="stack">
      <p class="muted"><a href="/setup">Setup</a> · Slack</p>
      <h1>Connect Slack</h1>
      <p class="lead">The morning digest is posted in a channel you pick, with buttons to acknowledge or snooze. About 3 minutes.</p>
      <ol class="steps numbered">
        <li><Ext href={props.manifestUrl}>Create Slack app</Ext>. Pick your workspace, then click <b>Next</b> and <b>Create</b>. Everything is filled in for you.</li>
        <li>Click <b>Install to workspace</b>, then <b>Allow</b>.</li>
        <li>Open <b>OAuth &amp; Permissions</b> and copy the <b>Bot User OAuth Token</b> (it starts with <code>xoxb-</code>). Paste it below.</li>
        <li>Open <b>Basic Information</b>, then <b>App credentials</b>. Next to <b>Signing Secret</b> click <b>Show</b>, copy it, and paste it below.</li>
        <li>Pick the channel for the morning digest.</li>
      </ol>
      <form class="stack" method="post" action="/setup/slack">
        <div class="field">
          <label for="bot-token">Bot User OAuth Token</label>
          <input id="bot-token" name="botToken" type="password" autocomplete="off" spellcheck={false}
            placeholder={props.tokenHint ? `Saved token ending in ${props.tokenHint}` : 'xoxb-…'} />
        </div>
        <div class="field">
          <label for="signing-secret">Signing Secret</label>
          <input id="signing-secret" name="signingSecret" type="password" autocomplete="off" spellcheck={false}
            placeholder={props.secretHint ? `Saved secret ending in ${props.secretHint}` : '32 letters and numbers'} />
        </div>
        <button class="btn primary" type="submit">Save and continue</button>
      </form>
      {props.channels && props.channels.length > 0 ? (
        <form class="stack card" method="post" action="/setup/slack/channel">
          <div class="field">
            <label for="channel">Channel for the morning digest</label>
            <select id="channel" name="channel" required>
              {props.channels.map((ch) => (
                <option value={ch.id} selected={ch.id === props.selectedChannel}>{ch.isPrivate ? `${ch.name} (private)` : `#${ch.name}`}</option>
              ))}
            </select>
            <span class="help">For a private channel, first type /invite @Agency automations in that channel.</span>
          </div>
          <button class="btn" type="submit">Send a test message</button>
        </form>
      ) : null}
      <TestOutcome result={props.result ?? (connected ? { ok: true as const, summary: props.record!.summary ?? 'Connected.' } : null)} />
      {connected ? <p><a class="btn" href="/setup">Back to setup</a></p> : null}
      <Stuck />
    </div>
  );
};

export const ConnectionsPage = (props: { records: Record<ConnectionKind, ConnectionRecord | null>; result?: { kind: ConnectionKind; result: TestResult } | null }) => (
  <div class="stack">
    <h1>Connections</h1>
    <p class="lead">Every service this app uses. Test any of them at any time. Fix opens the setup step again.</p>
    <table class="connections">
      <thead><tr><th scope="col">Service</th><th scope="col">Status</th><th scope="col">Last test</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        {(Object.keys(KIND_LABELS) as ConnectionKind[]).map((kind) => {
          const r = props.records[kind];
          return (
            <tr>
              <td data-label="Service"><b>{KIND_LABELS[kind]}</b>{r?.summary ? <div class="muted small">{r.summary}</div> : null}</td>
              <td data-label="Status"><Status record={r} /></td>
              <td data-label="Last test" class="muted small">{r?.lastTestAt ? r.lastTestAt.replace('T', ' ').slice(0, 16) + ' UTC' : 'Never'}</td>
              <td class="actions">
                {r && !NO_TEST.includes(kind) ? (
                  <form method="post" action={`/connections/${kind}/test`} style="display:inline"><button class="btn" type="submit">Test</button></form>
                ) : null}
                <a class="btn" href={STEP_PATH[kind]}>{r ? 'Fix' : 'Set up'}</a>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    {props.result ? (
      <div>
        <h2>{KIND_LABELS[props.result.kind]}</h2>
        <TestOutcome result={props.result.result} />
      </div>
    ) : null}
  </div>
);
