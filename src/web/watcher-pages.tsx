// Watcher screens: clients, rules, Google Ads script, CSV upload, run history.
import type { Child } from 'hono/jsx';
import type { TestResult } from '../connections/types.js';
import { CSV_FIELD_LABELS, CSV_FIELDS, type CsvMapping } from '../connectors/csv.js';
import type { Run, WatchRule } from '../domain/types.js';
import type { LiveClient } from '../store/live.js';
import { displayValue, RULE_FORMS, type RuleForm } from '../watcher/rules-config.js';
import { CONTACT_EMAIL } from './contact.js';
import { TestOutcome } from './setup-pages.js';

const SOURCE_LABELS: Record<string, string> = { meta_ads: 'Meta Ads', google_ads: 'Google Ads', csv: 'CSV upload' };
const Crumb = (props: { label: string }) => <p class="muted"><a href="/setup">Setup</a> · {props.label}</p>;
const Stuck = () => <p class="muted help-line">Stuck? Contact TheDarkHorse at {CONTACT_EMAIL}.</p>;
const Notice = (props: { message?: string | null; ok?: string | null }) =>
  props.message ? <div class="notice" role="alert"><strong>{props.message}</strong></div>
    : props.ok ? <div class="result-ok" role="status"><span class="dot on" aria-hidden="true" /> <span>{props.ok}</span></div> : null;

export interface ClientRowView {
  client: LiveClient | null;
  /** For a Meta account that isn't a client yet. */
  pending?: { id: string; name: string };
}

export const ClientsPage = (props: {
  rows: ClientRowView[]; currency: string; actionTypes: string[]; saved?: boolean; error?: string | null;
}) => (
  <div class="stack">
    <h1>Clients</h1>
    <p class="lead">Tick the accounts to watch and enter each monthly budget ({props.currency}). Budget pace is checked only when a budget is set.</p>
    <Notice message={props.error} ok={props.saved ? 'Saved.' : null} />
    {props.rows.length === 0 ? (
      <div class="card stack">
        <h2>No accounts yet</h2>
        <p class="muted">Connect Meta Ads, add the Google Ads script, or upload a CSV. Accounts appear here.</p>
        <p><a class="btn primary" href="/setup">Go to setup</a></p>
      </div>
    ) : (
      <form method="post" action="/clients" class="stack">
        <table class="clients">
          <thead><tr><th scope="col">Watch</th><th scope="col">Account</th><th scope="col">Monthly budget</th><th scope="col">Conversion</th><th scope="col"><span class="sr-only">Rules</span></th></tr></thead>
          <tbody>
            {props.rows.map((r) => {
              const id = r.client?.id ?? r.pending!.id;
              const name = r.client?.name ?? r.pending!.name;
              const source = r.client?.source ?? 'meta_ads';
              return (
                <tr>
                  <td data-label="Watch"><input type="checkbox" name={`watch:${id}`} value="1" checked={r.client ? r.client.watched : false} aria-label={`Watch ${name}`} style="width:auto;height:auto" /></td>
                  <td data-label="Account"><b>{name}</b><div class="muted small">{SOURCE_LABELS[source] ?? source}</div></td>
                  <td data-label="Monthly budget">
                    <input name={`budget:${id}`} inputmode="decimal" aria-label={`Monthly budget for ${name}`}
                      value={r.client && r.client.monthlyBudgetCents > 0 ? String(r.client.monthlyBudgetCents / 100) : ''} placeholder="0" />
                  </td>
                  <td data-label="Conversion">
                    {source === 'meta_ads' ? (
                      <select name={`conv:${id}`} aria-label={`What counts as a conversion for ${name}`}>
                        <option value="">Purchases, then leads (default)</option>
                        {props.actionTypes.map((t) => <option value={t} selected={r.client?.conversionAction === t}>{t}</option>)}
                      </select>
                    ) : <span class="muted small">From the source</span>}
                  </td>
                  <td class="actions">{r.client ? <a class="btn" href={`/clients/${encodeURIComponent(r.client.id)}`}>Rules</a> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div><button class="btn primary" type="submit">Save clients</button></div>
      </form>
    )}
  </div>
);

/** One rule as a sentence with inline number fields. `prefix` keeps fields of several rules apart. */
export const RuleSentence = (props: { form: RuleForm; params: Record<string, unknown>; prefix: string }) => {
  const parts = props.form.sentence.split(/\{(\w+)\}/);
  return (
    <p class="sentence">
      {parts.map((part, i) => {
        if (i % 2 === 0) return part;
        const field = props.form.fields.find((f) => f.key === part)!;
        return (
          <input class="inline" name={`${props.prefix}${field.key}`} inputmode="decimal" aria-label={field.label}
            value={displayValue(field, props.params)} size={6} />
        );
      })}
    </p>
  );
};

export const RulesPage = (props: { rules: WatchRule[]; currency: string; errors: Record<string, string>; saved?: boolean }) => (
  <div class="stack">
    <h1>Rules</h1>
    <p class="lead">Agency-wide rules for every watched client. Money is in {props.currency}. A client can have its own numbers on its Rules page.</p>
    <Notice ok={props.saved && Object.keys(props.errors).length === 0 ? 'Rules saved.' : null} />
    <form method="post" action="/rules" class="stack">
      {RULE_FORMS.map((form) => {
        const rule = props.rules.find((r) => r.clientId === null && r.ruleType === form.type);
        return (
          <section class="card stack" aria-label={form.title}>
            <div class="row-between">
              <span class="label">{form.title}</span>
              <label class="toggle"><input type="checkbox" name={`${form.type}:active`} value="1" checked={rule?.active ?? form.activeByDefault} style="width:auto;height:auto" /> On</label>
            </div>
            <RuleSentence form={form} params={rule?.params ?? form.defaults} prefix={`${form.type}:`} />
            {props.errors[form.type] ? <div class="error" role="alert">{props.errors[form.type]}</div> : null}
          </section>
        );
      })}
      <div><button class="btn primary" type="submit">Save rules</button></div>
    </form>
  </div>
);

export const ClientRulesPage = (props: {
  client: LiveClient; rules: WatchRule[]; currency: string; errors: Record<string, string>; saved?: boolean;
}) => (
  <div class="stack">
    <p class="muted"><a href="/clients">Clients</a> · {props.client.name}</p>
    <h1>Rules for {props.client.name}</h1>
    <p class="lead">Use the agency numbers, or set this client's own. Money is in {props.currency}.</p>
    <Notice ok={props.saved && Object.keys(props.errors).length === 0 ? 'Saved.' : null} />
    <form method="post" action={`/clients/${encodeURIComponent(props.client.id)}`} class="stack">
      {RULE_FORMS.map((form) => {
        const own = props.rules.find((r) => r.clientId === props.client.id && r.ruleType === form.type);
        const agency = props.rules.find((r) => r.clientId === null && r.ruleType === form.type);
        return (
          <section class="card stack" aria-label={form.title}>
            <div class="row-between">
              <span class="label">{form.title}</span>
              <select name={`${form.type}:mode`} aria-label={`${form.title} for this client`} style="width:auto">
                <option value="agency" selected={!own}>Agency setting{agency && !agency.active ? ' (off)' : ''}</option>
                <option value="own" selected={!!own && own.active}>This client's own numbers</option>
                <option value="off" selected={!!own && !own.active}>Off for this client</option>
              </select>
            </div>
            <RuleSentence form={form} params={own?.params ?? agency?.params ?? form.defaults} prefix={`${form.type}:`} />
            {props.errors[form.type] ? <div class="error" role="alert">{props.errors[form.type]}</div> : null}
          </section>
        );
      })}
      <div><button class="btn primary" type="submit">Save</button></div>
    </form>
  </div>
);

export const GoogleAdsStepPage = (props: { script: string; status: TestResult }) => (
  <div class="stack">
    <Crumb label="Google Ads" />
    <h1>Connect Google Ads</h1>
    <p class="lead">Google Ads sends your results to this app once a day using a small script. You paste it once. It reads results only. About 5 minutes.</p>
    <ol class="steps numbered">
      <li>In Google Ads, open <b>Tools</b>, then <b>Bulk actions</b>, then <b>Scripts</b>.</li>
      <li>Click <b>+</b>, then <b>New script</b>. Delete what's there and paste the script below.</li>
      <li>Click <b>Authorize</b> and allow access.</li>
      <li>Click <b>Run</b> once. This page shows the data arriving.</li>
      <li>Click <b>Save</b>. In the scripts list, set <b>Frequency</b> to <b>Daily</b>, before your morning check time.</li>
    </ol>
    <div class="stack">
      <div class="row-between"><b>Your script</b><button class="btn" type="button" data-copy="gads-script">Copy script</button></div>
      <pre class="mono-block script" id="gads-script">{props.script}</pre>
    </div>
    <div class="row-between">
      <b>Status</b>
      <a class="btn" href="/setup/google-ads">Check again</a>
    </div>
    <TestOutcome result={props.status} />
    <p class="muted small">New accounts appear on the Clients page, not watched yet. Tick the ones to watch.</p>
    <Stuck />
    <script dangerouslySetInnerHTML={{ __html: COPY_JS }} />
  </div>
);

export const COPY_JS = `document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){var t=document.getElementById(b.getAttribute('data-copy')).textContent;navigator.clipboard.writeText(t).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy script';},2000);});});});`;

export const CsvStepPage = (props: {
  result?: TestResult | { ok: true; summary: string } | null; headers?: string[]; mapping?: CsvMapping; csvText?: string; lastSummary?: string | null;
}) => (
  <div class="stack">
    <Crumb label="CSV upload" />
    <h1>Upload a CSV</h1>
    <p class="lead">For any source without a connection. Export a daily report with one row per ad set per day.</p>
    {props.headers && props.mapping ? (
      <form method="post" action="/setup/csv/import" class="stack card">
        <h2>Match the columns</h2>
        <p class="muted">The app guessed from the column names. Check each one. The matching is saved for your next upload.</p>
        {CSV_FIELDS.map((f) => (
          <div class="field">
            <label for={`map-${f}`}>{CSV_FIELD_LABELS[f]}</label>
            <select id={`map-${f}`} name={`map:${f}`}>
              <option value="">Choose a column</option>
              {props.headers!.map((h) => <option value={h} selected={props.mapping![f] === h}>{h}</option>)}
            </select>
          </div>
        ))}
        <textarea name="csv" hidden>{props.csvText}</textarea>
        <div><button class="btn primary" type="submit">Import</button></div>
      </form>
    ) : (
      <form method="post" action="/setup/csv" enctype="multipart/form-data" class="stack">
        <div class="field">
          <label for="csv-file">CSV file</label>
          <input id="csv-file" name="file" type="file" accept=".csv,text/csv" required style="height:auto;padding:8px" />
          <span class="help">Columns needed: date, account, ad set, spend, impressions, clicks, conversions. Dates like 2026-11-15.</span>
        </div>
        <div><button class="btn primary" type="submit">Upload</button></div>
      </form>
    )}
    <TestOutcome result={props.result as TestResult | null | undefined} />
    {props.lastSummary && !props.result ? <p class="muted">Last import: {props.lastSummary}</p> : null}
    <Stuck />
  </div>
);

export const HistoryPage = (props: { runs: (Run & { trigger: string })[] }) => (
  <div class="stack">
    <p class="muted"><a href="/watcher">Watcher</a> · History</p>
    <h1>Check history</h1>
    <p class="lead">Every check, scheduled or run by hand. Open one to see its digest as it was that day.</p>
    {props.runs.length === 0 ? <p class="muted">No checks yet.</p> : (
      <table>
        <thead><tr><th scope="col">Date</th><th scope="col">How</th><th scope="col">Result</th><th scope="col">Accounts</th></tr></thead>
        <tbody>
          {props.runs.map((r) => (
            <tr>
              <td><a href={`/watcher/runs/${encodeURIComponent(r.id)}`}>{r.checkDate}</a></td>
              <td>{r.trigger === 'schedule' ? 'Scheduled' : 'Run by hand'}</td>
              <td>{r.status === 'ok' ? 'Checked' : r.status === 'partial' ? 'Some accounts failed' : r.status === 'running' ? 'Running' : 'Did not run'}</td>
              <td><span class="fig">{r.clientsChecked}</span> checked{r.clientsFailed ? <>, <span class="fig">{r.clientsFailed}</span> failed</> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </div>
);

export const WatcherHeader = (props: { isOwner: boolean; children?: Child }) => (
  <div class="row-between">
    <h1>Morning watcher</h1>
    <div class="row-gap">
      <a class="btn" href="/watcher/history">History</a>
      {props.isOwner ? <a class="btn" href="/rules">Rules</a> : null}
      {props.isOwner ? <form method="post" action="/watcher/run"><button class="btn primary" type="submit">Run check now</button></form> : null}
    </div>
    {props.children}
    <p class="lead" style="flex-basis:100%;margin:0">Each morning every watched ad set is checked against your rules. Acknowledge hides an alert while it keeps firing; Snooze hides it for 1, 3 or 7 days. An alert that gets 20% worse shows again.</p>
  </div>
);
