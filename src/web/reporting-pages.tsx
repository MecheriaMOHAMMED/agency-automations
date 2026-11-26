// Reporting screens and the email, AI and Google setup steps. Wording follows docs/SETUP_FLOW.md.
import type { ConnectionRecord } from '../connections/store.js';
import type { TestResult } from '../connections/types.js';
import { AI_PRESETS } from '../outputs/ai.js';
import { SMTP_PRESETS } from '../outputs/email.js';
import type { Change, Facts } from '../reporting/facts.js';
import { kpiLine, periodLabel, sourceLabel } from '../reporting/draft.js';
import { KPI_CHOICES, textOf, type Report, type ReportConfig } from '../reporting/run.js';
import type { LiveClient } from '../store/live.js';
import type { AgencySettings } from './agency.js';
import { CONTACT_EMAIL } from './contact.js';
import { Figures } from './digest-view.js';
import { TestOutcome } from './setup-pages.js';

const Crumb = (props: { label: string; href?: string; parent?: string }) => (
  <p class="muted"><a href={props.href ?? '/setup'}>{props.parent ?? 'Setup'}</a> · {props.label}</p>
);
const Stuck = () => <p class="muted help-line">Stuck? Contact TheDarkHorse at {CONTACT_EMAIL}.</p>;
const Ext = (props: { href: string; children?: unknown }) => <a href={props.href} target="_blank" rel="noopener noreferrer">{props.children as string}</a>;
const Message = (props: { text?: string | null; ok?: boolean }) =>
  props.text ? (props.ok ? <div class="result-ok" role="status"><span class="dot on" aria-hidden="true" /> <span>{props.text}</span></div>
    : <div class="notice" role="alert"><strong>{props.text}</strong></div>) : null;

const STATUS_LABELS: Record<string, string> = {
  drafting: 'Being written', drafted: 'Waiting for approval', needs_review: 'Needs review', edited: 'Edited, waiting for approval',
  approved: 'Approved', sent: 'Sent', skipped: 'Skipped', failed: 'Not sent',
};
const KPI_LABELS: Record<string, string> = {
  conversions: 'Conversions', cpa: 'CPA', spend: 'Spend', ctr: 'CTR', clicks: 'Clicks', impressions: 'Impressions',
  sessions: 'Sessions (GA4)', conversion_rate: 'Conversion rate (GA4)',
};
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// ---------- Setup steps ----------

export const EmailStepPage = (props: { record: ConnectionRecord | null; config: { preset: string; host: string; port: number; user: string; fromName: string } | null; passwordHint?: string; result?: TestResult | null; agencyName: string }) => {
  const c = props.config;
  const preset = c?.preset ?? 'gmail';
  return (
    <div class="stack">
      <Crumb label="Email" />
      <h1>Connect email</h1>
      <p class="lead">Reports are sent to your clients from this address. About 3 minutes.</p>
      <ol class="steps numbered">
        <li>Open <Ext href="https://myaccount.google.com/security">Google Account, Security</Ext> and make sure <b>2-Step Verification</b> is on.</li>
        <li>Open <Ext href="https://myaccount.google.com/apppasswords">App passwords</Ext>, name it <code>Agency automations</code>, and click <b>Create</b>.</li>
        <li>Copy the 16-letter password and paste it below with your email address.</li>
      </ol>
      <p class="muted small">Not on Gmail? Pick your provider below and use the password it gives for apps.</p>
      <form class="stack" method="post" action="/setup/email">
        <div class="field">
          <label for="preset">Email provider</label>
          <select id="preset" name="preset">
            {Object.entries(SMTP_PRESETS).map(([k, p]) => <option value={k} selected={k === preset} data-host={p.host} data-port={String(p.port)}>{p.label}</option>)}
          </select>
        </div>
        <div class="field">
          <label for="user">Email address</label>
          <input id="user" name="user" type="email" autocomplete="email" required value={c?.user ?? ''} placeholder="reports@youragency.com" />
        </div>
        <div class="field">
          <label for="password">App password</label>
          <input id="password" name="password" type="password" autocomplete="off" placeholder={props.passwordHint ? `Saved password ending in ${props.passwordHint}` : '16 letters'} />
        </div>
        <div class="field">
          <label for="from-name">Sender name</label>
          <input id="from-name" name="fromName" value={c?.fromName ?? props.agencyName} />
          <span class="help">What clients see as the sender.</span>
        </div>
        <details>
          <summary class="muted small">Server settings (filled in for you)</summary>
          <div class="stack" style="margin-top:12px">
            <div class="field"><label for="host">Server</label><input id="host" name="host" value={c?.host ?? SMTP_PRESETS[preset]!.host} /></div>
            <div class="field"><label for="port">Port</label><input id="port" name="port" inputmode="numeric" value={String(c?.port ?? SMTP_PRESETS[preset]!.port)} /></div>
          </div>
        </details>
        <button class="btn primary" type="submit">Save and send a test email</button>
      </form>
      <TestOutcome result={props.result ?? (props.record?.status === 'ok' ? { ok: true as const, summary: props.record.summary ?? 'Connected.' } : null)} />
      <Stuck />
      <script dangerouslySetInnerHTML={{ __html: `document.getElementById('preset').addEventListener('change',function(e){var o=e.target.selectedOptions[0];if(o.dataset.host){document.getElementById('host').value=o.dataset.host;document.getElementById('port').value=o.dataset.port;}});` }} />
    </div>
  );
};

export const AiStepPage = (props: { record: ConnectionRecord | null; config: { provider: string; baseUrl: string; model: string } | null; keyHint?: string; result?: TestResult | null }) => {
  const provider = props.config?.provider ?? 'groq';
  const preset = AI_PRESETS[provider]!;
  return (
    <div class="stack">
      <Crumb label="AI provider" />
      <h1>Connect an AI provider</h1>
      <p class="lead">Optional. Used only to write the short summary in client reports. Every number is checked against your data before anything is sent. Skip this and reports show numbers only.</p>
      <ol class="steps numbered">
        <li>Pick a provider. Groq has a free tier.</li>
        <li>Open your provider's API keys page{preset.keyUrl ? <> (<Ext href={preset.keyUrl}>open it</Ext>)</> : null}, create a key, and paste it below.</li>
        <li>Click <b>Save and test</b>.</li>
      </ol>
      <form class="stack" method="post" action="/setup/ai">
        <div class="field">
          <label for="provider">Provider</label>
          <select id="provider" name="provider">
            {Object.entries(AI_PRESETS).map(([k, p]) => <option value={k} selected={k === provider} data-url={p.baseUrl} data-model={p.model}>{p.label}</option>)}
          </select>
        </div>
        <div class="field">
          <label for="key">API key</label>
          <input id="key" name="apiKey" type="password" autocomplete="off" placeholder={props.keyHint ? `Saved key ending in ${props.keyHint}` : 'Paste the key here'} />
        </div>
        <div class="field">
          <label for="model">Model</label>
          <input id="model" name="model" value={props.config?.model ?? preset.model} />
          <span class="help">Filled in for you. Change it only if your provider names another model.</span>
        </div>
        <div class="field">
          <label for="base-url">Address</label>
          <input id="base-url" name="baseUrl" value={props.config?.baseUrl ?? preset.baseUrl} />
          <span class="help">Filled in for you. Needed only for Other or Ollama.</span>
        </div>
        <div class="row-gap">
          <button class="btn primary" type="submit">Save and test</button>
          {props.record ? <button class="btn" type="submit" name="remove" value="1">Stop using AI</button> : null}
        </div>
      </form>
      <TestOutcome result={props.result ?? (props.record?.status === 'ok' ? { ok: true as const, summary: props.record.summary ?? 'Connected.' } : null)} />
      {props.result && !props.result.ok && props.result.options?.length ? (
        <div class="card stack" aria-label="Models your key can use">
          <h2>Models your key can use</h2>
          <p class="muted">Click one to put it in the Model box, then click Save and test. Your key is saved, so you don't need to paste it again.</p>
          <div class="row-gap">
            {props.result.options.map((m) => <button class="btn small-btn pick-model" type="button" data-model={m}>{m}</button>)}
          </div>
        </div>
      ) : null}
      <Stuck />
      <script dangerouslySetInnerHTML={{ __html: `document.getElementById('provider').addEventListener('change',function(e){var o=e.target.selectedOptions[0];document.getElementById('base-url').value=o.dataset.url;document.getElementById('model').value=o.dataset.model;});document.querySelectorAll('.pick-model').forEach(function(b){b.addEventListener('click',function(){var m=document.getElementById('model');m.value=b.dataset.model;m.focus();m.scrollIntoView({block:'center'});});});` }} />
    </div>
  );
};

export const GoogleStepPage = (props: { record: ConnectionRecord | null; clientEmail?: string | null; result?: TestResult | null }) => (
  <div class="stack">
    <Crumb label="Google" />
    <h1>Connect Google (Analytics)</h1>
    <p class="lead">Optional. Adds sessions and conversion rate to client reports. One key file covers Google Analytics now and Google Drive later. About 8 minutes.</p>
    <ol class="steps numbered">
      <li>Open <Ext href="https://console.cloud.google.com/projectcreate">Google Cloud, Create project</Ext>. Name it <code>Agency automations</code>.</li>
      <li>Click <Ext href="https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com">Enable Google Analytics Data API</Ext>, then <Ext href="https://console.cloud.google.com/apis/library/drive.googleapis.com">Enable Google Drive API</Ext>.</li>
      <li>Open <Ext href="https://console.cloud.google.com/iam-admin/serviceaccounts">Service accounts</Ext>, click <b>Create service account</b>, name it <code>agency-automations</code>, and click <b>Done</b>.</li>
      <li>Open it, then <b>Keys</b>, <b>Add key</b>, <b>JSON</b>. A file downloads. Choose it below.</li>
      <li>In Google Analytics, open <b>Admin</b>, then <b>Property access management</b>, then <b>+</b>. Add the email shown below as <b>Viewer</b>. Do this for each client's property.</li>
      <li>On each client's report settings, paste its GA4 <b>Property ID</b> (Admin, then Property details) and click Test.</li>
    </ol>
    <section class="card stack" aria-labelledby="key-blocked-h">
      <h2 id="key-blocked-h">If Google says "Service account key creation is disabled"</h2>
      <p class="muted">Google blocks key files by default in Google Workspace organisations. Allow them for this one project only; the rest of your organisation stays protected. About 3 minutes.</p>
      <ol class="steps numbered">
        <li>In Google Cloud, pick your <b>organisation</b> in the project picker at the top. Open <Ext href="https://console.cloud.google.com/iam-admin/iam">IAM</Ext>, click <b>Grant access</b>, enter your own email and add the role <b>Organization Policy Administrator</b>. Save.</li>
        <li>Pick the <code>Agency automations</code> project in the picker. Open <Ext href="https://console.cloud.google.com/iam-admin/orgpolicies">Organization policies</Ext> and search for <b>Disable service account key creation</b>.</li>
        <li>Open it, click <b>Manage policy</b>, choose <b>Override parent's policy</b>, then <b>Add rule</b>, set <b>Enforcement</b> to <b>Off</b>, and click <b>Set policy</b>. If the search shows two of these policies, turn off each one that says <b>Enforced</b>.</li>
        <li>Wait two minutes, then go back to step 4 above.</li>
      </ol>
      <p class="muted">Can't change organisation policies? Create the project with a personal Gmail account instead. It has no organisation, so nothing blocks the key, and step 5 still gives it access to your Analytics.</p>
    </section>
    <form class="stack" method="post" action="/setup/google" enctype="multipart/form-data">
      <div class="field">
        <label for="key-file">Key file (.json)</label>
        <input id="key-file" name="file" type="file" accept=".json,application/json" required style="height:auto;padding:8px" />
      </div>
      <div><button class="btn primary" type="submit">Upload and test</button></div>
    </form>
    <TestOutcome result={props.result ?? (props.record?.status === 'ok' ? { ok: true as const, summary: props.record.summary ?? 'Connected.' } : null)} />
    {props.clientEmail ? (
      <div class="stack">
        <div class="row-between"><b>Email to add in Google Analytics</b><button class="btn" type="button" data-copy="sa-email">Copy</button></div>
        <div class="mono-block" id="sa-email">{props.clientEmail}</div>
      </div>
    ) : null}
    <Stuck />
    <script dangerouslySetInnerHTML={{ __html: `document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){navigator.clipboard.writeText(document.getElementById(b.getAttribute('data-copy')).textContent);b.textContent='Copied';});});` }} />
  </div>
);

// ---------- Reports ----------

export const ReportsPage = (props: { clients: { client: LiveClient; config: ReportConfig }[]; reports: Report[]; isOwner: boolean; message?: string | null; emailReady: boolean }) => (
  <div class="stack">
    <h1>Client reports</h1>
    <p class="lead">Weekly or monthly summaries, drafted from your data. Nothing goes to a client until someone approves it.</p>
    <Message text={props.message} ok />
    {!props.emailReady && props.isOwner ? <div class="notice"><strong>Email isn't connected yet.</strong><span>Reports can be drafted, but not sent. <a href="/setup/email">Connect email</a>.</span></div> : null}
    <section class="stack" aria-labelledby="recent-h">
      <h2 id="recent-h">Recent reports</h2>
      {props.reports.length === 0 ? <p class="muted">No reports yet.</p> : (
        <table>
          <thead><tr><th scope="col">Client</th><th scope="col">Period</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {props.reports.map((r) => (
              <tr>
                <td><a href={`/reports/${r.id}`}>{r.clientName}</a></td>
                <td>{periodLabel(r.periodStart, r.periodEnd)}</td>
                <td>{r.status === 'needs_review' ? <b>{STATUS_LABELS[r.status]}</b> : STATUS_LABELS[r.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
    {props.isOwner ? (
      <section class="stack" aria-labelledby="settings-h">
        <h2 id="settings-h">Report settings</h2>
        {props.clients.length === 0 ? <p class="muted">Add clients first on the <a href="/clients">Clients</a> page.</p> : (
          <table>
            <thead><tr><th scope="col">Client</th><th scope="col">Schedule</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {props.clients.map(({ client, config }) => (
                <tr>
                  <td>{client.name}</td>
                  <td class="muted small">{config.active ? (config.cadence === 'weekly' ? `Weekly, ${DAYS[config.sendDay - 1]} at ${config.sendTime}` : `Monthly, on the 1st at ${config.sendTime}`) : 'Off'}</td>
                  <td class="actions">
                    <a class="btn" href={`/reporting/clients/${encodeURIComponent(client.id)}`}>Settings</a>
                    <form method="post" action={`/reporting/clients/${encodeURIComponent(client.id)}/draft`} style="display:inline"><button class="btn" type="submit">Draft now</button></form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    ) : null}
  </div>
);

export const ReportConfigPage = (props: { client: LiveClient; config: ReportConfig; ga4PropertyId: string | null; error?: string | null; saved?: boolean; ga4Result?: TestResult | null }) => {
  const c = props.config;
  return (
    <div class="stack">
      <Crumb label={props.client.name} href="/reporting" parent="Reports" />
      <h1>Report settings for {props.client.name}</h1>
      <Message text={props.error} />
      <Message text={props.saved && !props.error ? 'Saved.' : null} ok />
      <form class="stack" method="post" action={`/reporting/clients/${encodeURIComponent(props.client.id)}`}>
        <label class="toggle"><input type="checkbox" name="active" value="1" checked={c.active} style="width:auto;height:auto" /> Send reports for this client</label>
        <div class="field">
          <label for="cadence">How often</label>
          <select id="cadence" name="cadence">
            <option value="weekly" selected={c.cadence === 'weekly'}>Weekly (the previous 7 days)</option>
            <option value="monthly" selected={c.cadence === 'monthly'}>Monthly (the previous month, on the 1st)</option>
          </select>
        </div>
        <div class="field">
          <label for="send-day">Day (weekly reports)</label>
          <select id="send-day" name="sendDay">{DAYS.map((d, i) => <option value={String(i + 1)} selected={c.sendDay === i + 1}>{d}</option>)}</select>
        </div>
        <div class="field">
          <label for="send-time">Time the draft is ready</label>
          <input id="send-time" name="sendTime" type="time" value={c.sendTime} />
          <span class="help">In your agency's timezone. You approve it before it goes to the client.</span>
        </div>
        <div class="field">
          <label for="recipients">Client email addresses</label>
          <input id="recipients" name="recipients" value={c.recipients.join(', ')} placeholder="name@client.com, other@client.com" />
          <span class="help">Separate several with commas.</span>
        </div>
        <div class="field">
          <label for="tone">Tone</label>
          <select id="tone" name="tone">
            <option value="plain" selected={c.tone === 'plain'}>Plain and direct</option>
            <option value="friendly" selected={c.tone === 'friendly'}>Friendly</option>
            <option value="formal" selected={c.tone === 'formal'}>Formal</option>
          </select>
        </div>
        <fieldset class="field" style="border:0;padding:0;margin:0">
          <legend style="font-weight:600;font-size:14px;margin-bottom:6px">Metrics the client cares about, in order</legend>
          {KPI_CHOICES.map((k) => (
            <label class="toggle"><input type="checkbox" name="kpis" value={k} checked={c.kpis.includes(k)} style="width:auto;height:auto" /> {KPI_LABELS[k]}</label>
          ))}
        </fieldset>
        <div class="field">
          <label for="ga4">GA4 Property ID (optional)</label>
          <input id="ga4" name="ga4PropertyId" inputmode="numeric" value={props.ga4PropertyId ?? ''} placeholder="123456789" />
          <span class="help">In Google Analytics: Admin, then Property details. Connect Google in Setup first.</span>
        </div>
        <div class="row-gap">
          <button class="btn primary" type="submit">Save</button>
          <button class="btn" type="submit" name="testGa4" value="1">Save and test GA4</button>
        </div>
      </form>
      <TestOutcome result={props.ga4Result} />
    </div>
  );
};

const pct = (c: Change) => (c.change_pct === null ? 'new' : `${c.change_pct > 0 ? '+' : ''}${c.change_pct.toFixed(1)}%`);

/** A metric value as people read it: money with the currency, rates with %, counts grouped. */
export function formatMetric(key: string, v: number | null, currency: string): string {
  if (v === null) return '–';
  if (key === 'spend' || key === 'cpa') {
    const sym = ({ USD: '$', EUR: '€', GBP: '£' } as Record<string, string>)[currency];
    const n = v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return sym ? `${sym}${n}` : `${n} ${currency}`;
  }
  if (key === 'ctr' || key === 'conversion_rate') return `${v.toFixed(2)}%`;
  return v.toLocaleString('en-US');
}

const MetricRows = (props: { facts: Facts }) => {
  const t = props.facts.totals as Record<string, Change | undefined>;
  const keys = ['spend', 'conversions', 'cpa', 'ctr', 'clicks', 'impressions', 'sessions', 'conversion_rate'];
  const cur = props.facts.currency;
  return (
    <table>
      <thead><tr><th scope="col">Metric</th><th scope="col">This period</th><th scope="col">Previous</th><th scope="col">Change</th></tr></thead>
      <tbody>
        {keys.filter((k) => t[k]).map((k) => (
          <tr>
            <td>{KPI_LABELS[k]}</td>
            <td><span class="fig">{formatMetric(k, t[k]!.current, cur)}</span></td>
            <td class="muted">{formatMetric(k, t[k]!.previous, cur)}</td>
            <td><span class="fig">{pct(t[k]!)}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export const ReportPage = (props: { report: Report; message?: string | null; messageOk?: boolean; canAct: boolean }) => {
  const r = props.report;
  const open = ['drafted', 'needs_review', 'edited'].includes(r.status);
  return (
    <div class="stack">
      <p class="muted"><a href="/reporting">Reports</a> · {r.clientName}</p>
      <div class="row-between">
        <h1>{r.clientName} · {periodLabel(r.periodStart, r.periodEnd)}</h1>
        <span class="status"><span class={r.status === 'sent' ? 'dot on' : 'dot'} aria-hidden="true" />{STATUS_LABELS[r.status]}</span>
      </div>
      <Message text={props.message} ok={props.messageOk} />
      {r.status === 'needs_review' ? (
        <div class="notice" role="alert">
          <strong>Needs review: these figures don't match the data.</strong>
          <span><Figures text={r.flaggedFigures.join(', ')} /></span>
          <span>Change or remove them in the text below, then save. The report can't be sent until every figure matches.</span>
        </div>
      ) : null}
      {r.note ? <p class="muted">{r.note}</p> : null}
      {r.facts.missing_sources.length > 0 ? <p class="muted">No data this period from: {r.facts.missing_sources.map(sourceLabel).join(', ')}.</p> : null}
      {r.error ? <div class="notice" role="alert"><strong>Last send failed.</strong><span>{r.error}</span></div> : null}
      <p class="mono-block"><Figures text={kpiLine(r.facts)} /></p>
      <MetricRows facts={r.facts} />
      {open && props.canAct ? (
        <form class="stack" method="post" action={`/reports/${r.id}/edit`}>
          <div class="field">
            <label for="text">Summary</label>
            <textarea id="text" name="text" rows={14} style="font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:10px 12px;width:100%">{textOf(r)}</textarea>
            <span class="help">Edit freely. Every figure you write is checked against the data when you save.</span>
          </div>
          <div><button class="btn" type="submit">Save edits</button></div>
        </form>
      ) : (
        <div class="card"><p style="white-space:pre-wrap;margin:0">{textOf(r)}</p></div>
      )}
      {open && props.canAct ? (
        <div class="row-gap">
          {r.status !== 'needs_review' ? <form method="post" action={`/reports/${r.id}/approve`}><button class="btn primary" type="submit">Approve and send</button></form> : null}
          <form method="post" action={`/reports/${r.id}/skip`}><button class="btn" type="submit">Skip this period</button></form>
          <a class="btn" href={`/reports/${r.id}/print`} target="_blank" rel="noopener">Print or save as PDF</a>
        </div>
      ) : (
        <div class="row-gap">
          {r.status === 'failed' && props.canAct ? <form method="post" action={`/reports/${r.id}/retry`}><button class="btn primary" type="submit">Try sending again</button></form> : null}
          <a class="btn" href={`/reports/${r.id}/print`} target="_blank" rel="noopener">Print or save as PDF</a>
        </div>
      )}
    </div>
  );
};

/** Print-ready page: light, no app chrome. "Save as PDF" from the browser's print dialog. */
export function printHtml(r: Report, agencyName: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const t = r.facts.totals as Record<string, Change | undefined>;
  const rows = ['spend', 'conversions', 'cpa', 'ctr', 'sessions', 'conversion_rate'].filter((k) => t[k])
    .map((k) => `<tr><td>${KPI_LABELS[k]}</td><td>${formatMetric(k, t[k]!.current, r.facts.currency)}</td><td>${formatMetric(k, t[k]!.previous, r.facts.currency)}</td><td>${pct(t[k]!)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.clientName)} · ${esc(periodLabel(r.periodStart, r.periodEnd))}</title>
<style>body{margin:0;background:#fff;color:#18181B;font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 16px}h1{font-size:22px;margin:0 0 4px}.muted{color:#71717A}
table{width:100%;border-collapse:collapse;margin:16px 0}td,th{text-align:left;padding:8px;border-bottom:1px solid #E4E4E7;font-size:14px}
.text{white-space:pre-wrap}button{font:inherit;padding:8px 14px;border:1px solid #E4E4E7;border-radius:8px;background:#fff;cursor:pointer}
@media print{button{display:none}}</style></head><body><main>
<p class="muted">${esc(agencyName)}</p><h1>${esc(r.clientName)} · ${esc(periodLabel(r.periodStart, r.periodEnd))}</h1>
<table><thead><tr><th>Metric</th><th>This period</th><th>Previous</th><th>Change</th></tr></thead><tbody>${rows}</tbody></table>
<div class="text">${esc(textOf(r))}</div>
<p><button onclick="window.print()">Print or save as PDF</button></p></main></body></html>`;
}

// ---------- Settings ----------

export const SettingsPage = (props: { agency: AgencySettings; contactLine: boolean; timezones: string[]; currencies: string[]; message?: string | null; ok?: boolean }) => (
  <div class="stack">
    <h1>Settings</h1>
    <p class="lead">Your agency's details. Changes apply from the next check and the next report.</p>
    <Message text={props.message} ok={props.ok} />
    <form class="stack" method="post" action="/settings">
      <div class="field"><label for="name">Agency name</label><input id="name" name="name" required value={props.agency.name} /></div>
      <div class="field">
        <label for="timezone">Timezone</label>
        <select id="timezone" name="timezone">{props.timezones.map((tz) => <option value={tz} selected={tz === props.agency.timezone}>{tz}</option>)}</select>
      </div>
      <div class="field">
        <label for="currency">Currency</label>
        <select id="currency" name="currency">{props.currencies.map((c) => <option value={c} selected={c === props.agency.currency}>{c}</option>)}</select>
      </div>
      <div class="field">
        <label for="check-time">Morning check time</label>
        <input id="check-time" name="checkTime" type="time" value={props.agency.checkTime} />
      </div>
      <label class="toggle"><input type="checkbox" name="contactLine" value="1" checked={props.contactLine} style="width:auto;height:auto" /> Show "Built by TheDarkHorse" with the contact email at the end of each digest</label>
      <div><button class="btn primary" type="submit">Save settings</button></div>
    </form>
    <p class="muted"><a href="/team">Team members</a> · <a href="/connections">Connections</a></p>
    <p class="muted small">To update the app, open your Railway project and click Redeploy. Your data and settings stay.</p>
  </div>
);
