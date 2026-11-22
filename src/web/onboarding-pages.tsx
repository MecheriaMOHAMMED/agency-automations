// Onboarding screens and the Drive and ClickUp setup steps.
import type { ConnectionRecord } from '../connections/store.js';
import type { TestResult } from '../connections/types.js';
import type { ClickUpSpace } from '../outputs/clickup.js';
import type { IntakeInput, Onboarding, Problems, StepName } from '../onboarding/run.js';
import { checklistToText, foldersToText, tasksToText, BASE, type ServiceTemplate } from '../onboarding/templates.js';
import type { User } from './auth.js';
import { CONTACT_EMAIL } from './contact.js';
import { TestOutcome } from './setup-pages.js';

const Stuck = () => <p class="muted help-line">Stuck? Contact TheDarkHorse at {CONTACT_EMAIL}.</p>;
const Ext = (props: { href: string; children?: unknown }) => <a href={props.href} target="_blank" rel="noopener noreferrer">{props.children as string}</a>;
const Err = (props: { text?: string }) => (props.text ? <span class="help" role="alert" style="color:var(--text)">{props.text}</span> : null);
const Message = (props: { text?: string | null; ok?: boolean }) =>
  props.text ? (props.ok ? <div class="result-ok" role="status"><span class="dot on" aria-hidden="true" /> <span>{props.text}</span></div>
    : <div class="notice" role="alert"><strong>{props.text}</strong></div>) : null;

const STEP_LABEL: Record<StepName, string> = { drive: 'Drive folder', board: 'ClickUp list', slack: 'Slack channel', email: 'Welcome email', summary: 'Summary to the account manager' };
const STATUS: Record<string, string> = {
  needs_confirmation: 'Waiting for your answer', running: 'Running', done: 'Done', partial: 'Needs attention', cancelled: 'Cancelled',
};
const STEP_STATUS: Record<string, string> = { pending: 'Waiting', done: 'Done', failed: 'Failed', skipped: 'Skipped' };

// ---------- Setup: Drive and ClickUp ----------

export const DriveStepPage = (props: { record: ConnectionRecord | null; googleReady: boolean; clientEmail: string | null; result?: TestResult | null }) => (
  <div class="stack">
    <p class="muted"><a href="/setup">Setup</a> · Google Drive</p>
    <h1>Connect Google Drive</h1>
    <p class="lead">New clients get a folder with your standard subfolders. It needs a Shared drive (Google Workspace), because a service account has no storage of its own. About 3 minutes.</p>
    {props.googleReady ? null : <div class="notice"><strong>Connect Google first.</strong><span><a href="/setup/google">Upload the key file</a>, then come back.</span></div>}
    <ol class="steps numbered">
      <li>In Google Drive, open <b>Shared drives</b>. Pick the one for client folders, or click <b>New</b> to make one.</li>
      <li>Open it, click <b>Manage members</b>, and add this email as <b>Content manager</b>:{props.clientEmail ? <div class="mono-block" style="margin-top:6px">{props.clientEmail}</div> : null}</li>
      <li>Copy the Shared drive's address from the browser bar and paste it below.</li>
    </ol>
    <form class="stack" method="post" action="/setup/drive">
      <div class="field">
        <label for="link">Shared drive link</label>
        <input id="link" name="link" placeholder="https://drive.google.com/drive/folders/…" value={(props.record?.details.driveId as string | undefined) ? `https://drive.google.com/drive/folders/${props.record!.details.driveId}` : ''} />
      </div>
      <div><button class="btn primary" type="submit">Save and test</button></div>
    </form>
    <TestOutcome result={props.result ?? (props.record?.status === 'ok' ? { ok: true as const, summary: props.record.summary ?? 'Connected.' } : null)} />
    <Stuck />
  </div>
);

export const ClickUpStepPage = (props: { record: ConnectionRecord | null; tokenHint?: string; spaces: ClickUpSpace[]; result?: TestResult | null }) => (
  <div class="stack">
    <p class="muted"><a href="/setup">Setup</a> · ClickUp</p>
    <h1>Connect ClickUp</h1>
    <p class="lead">New clients get a list with your standard tasks and due dates. The task list lives in the app (Onboarding, then Templates), so you don't need a ClickUp template. About 2 minutes.</p>
    <ol class="steps numbered">
      <li>In ClickUp, click your avatar, then <b>Settings</b>, <b>Apps</b>, <b>API Token</b>, then <b>Generate</b>.</li>
      <li>Copy it (it starts with <code>pk_</code>) and paste it below.</li>
      <li>Pick the Space where new client lists go.</li>
    </ol>
    <form class="stack" method="post" action="/setup/clickup">
      <div class="field">
        <label for="token">API token</label>
        <input id="token" name="token" type="password" autocomplete="off" placeholder={props.tokenHint ? `Saved token ending in ${props.tokenHint}` : 'pk_…'} />
      </div>
      {props.spaces.length > 0 ? (
        <div class="field">
          <label for="space">Space for client lists</label>
          <select id="space" name="space">
            {props.spaces.map((s) => <option value={`${s.teamId}:${s.id}`} selected={props.record?.details.spaceId === s.id}>{s.name} ({s.teamName})</option>)}
          </select>
        </div>
      ) : null}
      <div><button class="btn primary" type="submit">{props.spaces.length > 0 ? 'Save' : 'Save and test'}</button></div>
    </form>
    <TestOutcome result={props.result ?? (props.record?.status === 'ok' && props.record.details.spaceId ? { ok: true as const, summary: props.record.summary ?? 'Connected.' } : null)} />
    <Stuck />
  </div>
);

// ---------- Onboarding ----------

export const OnboardingListPage = (props: { items: Onboarding[]; isOwner: boolean }) => (
  <div class="stack">
    <div class="row-between">
      <h1>Onboarding</h1>
      <div class="row-gap">
        {props.isOwner ? <a class="btn" href="/onboarding/templates">Templates</a> : null}
        {props.isOwner ? <a class="btn" href="/onboarding/settings">Settings</a> : null}
        <a class="btn primary" href="/onboarding/new">New client</a>
      </div>
    </div>
    <p class="lead">One form sets up the folder, task list, Slack channel and welcome email. If a step fails, Retry continues where it stopped, without duplicates.</p>
    {props.items.length === 0 ? <p class="muted">No onboardings yet.</p> : (
      <table>
        <thead><tr><th scope="col">Client</th><th scope="col">Start date</th><th scope="col">Status</th></tr></thead>
        <tbody>
          {props.items.map((o) => (
            <tr>
              <td><a href={`/onboarding/${o.id}`}>{o.payload.clientName}</a></td>
              <td>{o.payload.startDate}</td>
              <td>{o.status === 'partial' || o.status === 'needs_confirmation' ? <b>{STATUS[o.status]}</b> : STATUS[o.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </div>
);

export const IntakePage = (props: { services: string[]; team: User[]; values: Partial<IntakeInput>; problems: Problems; today: string; ready: string[] }) => {
  const v = props.values;
  return (
    <div class="stack">
      <p class="muted"><a href="/onboarding">Onboarding</a> · New client</p>
      <h1>New client</h1>
      <p class="lead">About 30 seconds. {props.ready.length > 0 ? `This will set up: ${props.ready.join(', ')}.` : 'Nothing is connected yet, so only the client record will be created. Connect Drive, ClickUp, Slack or email in Setup.'}</p>
      {Object.keys(props.problems).length > 0 ? <Message text="Check the highlighted fields. Nothing was created." /> : null}
      <form class="stack" method="post" action="/onboarding/new">
        <div class="field"><label for="client">Client name</label><input id="client" name="clientName" required value={v.clientName ?? ''} placeholder="Bright Dental Group" /><Err text={props.problems.clientName} /></div>
        <div class="field"><label for="contact">Main contact's name</label><input id="contact" name="contactName" required value={v.contactName ?? ''} /><Err text={props.problems.contactName} /></div>
        <div class="field"><label for="email">Main contact's email</label><input id="email" name="contactEmail" type="email" required value={v.contactEmail ?? ''} placeholder="name@client.com" /><Err text={props.problems.contactEmail} /></div>
        <fieldset class="field" style="border:0;padding:0;margin:0">
          <legend style="font-weight:600;font-size:14px;margin-bottom:6px">Services</legend>
          {props.services.filter((s) => s !== BASE).map((s) => (
            <label class="toggle"><input type="checkbox" name="services" value={s} checked={(v.services ?? []).includes(s)} style="width:auto;height:auto" /> {s}</label>
          ))}
          <Err text={props.problems.services} />
        </fieldset>
        <div class="field">
          <label for="am">Account manager</label>
          <select id="am" name="accountManagerEmail">{props.team.map((u) => <option value={u.email} selected={u.email === v.accountManagerEmail}>{u.name}</option>)}</select>
          <Err text={props.problems.accountManagerEmail} />
        </div>
        <div class="field"><label for="team">Team members to add to the channel (optional)</label><input id="team" name="teamEmails" value={(v.teamEmails ?? []).join(', ')} placeholder="name@youragency.com, other@youragency.com" /><span class="help">Their Slack email addresses, separated by commas.</span><Err text={props.problems.teamEmails} /></div>
        <div class="field"><label for="start">Start date</label><input id="start" name="startDate" type="date" required value={v.startDate ?? props.today} /><Err text={props.problems.startDate} /></div>
        <div class="field"><label for="notes">Notes (optional)</label><textarea id="notes" name="notes" rows={3} style="font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:10px 12px;width:100%">{v.notes ?? ''}</textarea><span class="help">Pinned in the client's Slack channel.</span></div>
        <div><button class="btn primary" type="submit">Set up this client</button></div>
      </form>
    </div>
  );
};

export const OnboardingPage = (props: { o: Onboarding; message?: string | null; ok?: boolean }) => {
  const o = props.o;
  const emailFailed = o.steps.find((s) => s.step === 'email')?.status === 'failed';
  return (
    <div class="stack">
      <p class="muted"><a href="/onboarding">Onboarding</a> · {o.payload.clientName}</p>
      <div class="row-between">
        <h1>{o.payload.clientName}</h1>
        <span class="status"><span class={o.status === 'done' ? 'dot on' : 'dot'} aria-hidden="true" />{STATUS[o.status]}</span>
      </div>
      <Message text={props.message} ok={props.ok} />
      {o.status === 'needs_confirmation' ? (
        <div class="notice" role="alert">
          <strong>A client named {o.duplicateOf} already exists.</strong>
          <span>Continue anyway, or cancel? Nothing has been created yet.</span>
          <div class="row-gap" style="margin-top:8px">
            <form method="post" action={`/onboarding/${o.id}/continue`}><button class="btn primary" type="submit">Continue anyway</button></form>
            <form method="post" action={`/onboarding/${o.id}/cancel`}><button class="btn" type="submit">Cancel</button></form>
          </div>
        </div>
      ) : null}
      <p class="muted">Contact: {o.payload.contactName} ({o.payload.contactEmail}). Account manager: {o.payload.accountManagerName}. Start date {o.payload.startDate}. Services: {o.payload.services.join(', ')}.</p>
      {o.status !== 'needs_confirmation' && o.status !== 'cancelled' ? (
        <table>
          <thead><tr><th scope="col">Step</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead>
          <tbody>
            {o.steps.map((s) => (
              <tr>
                <td>{STEP_LABEL[s.step]}</td>
                <td class="nowrap">{s.status === 'failed' ? <b>{STEP_STATUS[s.status]}</b> : STEP_STATUS[s.status]}</td>
                <td class="small">
                  {s.externalUrl ? <><Ext href={s.externalUrl}>Open</Ext>{' '}</> : null}
                  {s.status === 'failed' ? s.error : s.detail}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {o.status === 'partial' ? (
        <div class="row-gap">
          <form method="post" action={`/onboarding/${o.id}/retry`}><button class="btn primary" type="submit">Retry</button></form>
          <span class="muted small">Finished steps are not repeated.</span>
        </div>
      ) : null}
      {emailFailed ? (
        <form class="stack card" method="post" action={`/onboarding/${o.id}/email`}>
          <div class="field">
            <label for="fix-email">Correct the contact's email, then send the welcome email again</label>
            <input id="fix-email" name="email" type="email" value={o.payload.contactEmail} />
          </div>
          <div><button class="btn" type="submit">Save and retry</button></div>
        </form>
      ) : null}
    </div>
  );
};

export const TemplatesPage = (props: { templates: ServiceTemplate[]; error?: string | null; saved?: boolean }) => (
  <div class="stack">
    <p class="muted"><a href="/onboarding">Onboarding</a> · Templates</p>
    <h1>Onboarding templates</h1>
    <p class="lead">What gets created for each service. "{BASE}" applies to all clients. One item per line.</p>
    <Message text={props.error} />
    <Message text={props.saved && !props.error ? 'Saved.' : null} ok />
    {[...props.templates, { service: '', folders: [], tasks: [], checklist: [] } as ServiceTemplate].map((t) => (
      <form class="card stack" method="post" action="/onboarding/templates">
        <div class="field">
          <label>{t.service ? 'Service' : 'Add a service'}</label>
          {t.service ? <><b>{t.service}</b><input type="hidden" name="service" value={t.service} /></> : <input name="service" placeholder="SEO" aria-label="New service name" />}
        </div>
        <div class="field">
          <label>Folders</label>
          <textarea name="folders" rows={3} style="font-family:var(--mono);font-size:13px;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px 10px;width:100%" aria-label={`Folders for ${t.service || 'the new service'}`}>{foldersToText(t.folders)}</textarea>
          <span class="help">Like "Reports" or "Ads/Meta" for a folder inside a folder.</span>
        </div>
        <div class="field">
          <label>Tasks</label>
          <textarea name="tasks" rows={4} style="font-family:var(--mono);font-size:13px;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px 10px;width:100%" aria-label={`Tasks for ${t.service || 'the new service'}`}>{tasksToText(t.tasks)}</textarea>
          <span class="help">Task name | days after the start date. Like "Kickoff call | 2".</span>
        </div>
        <div class="field">
          <label>Access checklist for the welcome email</label>
          <textarea name="checklist" rows={3} style="font-family:var(--mono);font-size:13px;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px 10px;width:100%" aria-label={`Checklist for ${t.service || 'the new service'}`}>{checklistToText(t.checklist)}</textarea>
          <span class="help">What the client must do | one line on how. Like "Add us as a partner in Business Manager | Business settings, then Partners".</span>
        </div>
        <div class="row-gap">
          <button class="btn" type="submit">{t.service ? 'Save' : 'Add service'}</button>
          {t.service && t.service !== BASE ? <button class="btn" type="submit" name="delete" value="1">Remove service</button> : null}
        </div>
      </form>
    ))}
  </div>
);

export const OnboardingSettingsPage = (props: { kickoffUrl: string | null; webhookUrl: string; saved?: boolean; error?: string | null }) => (
  <div class="stack">
    <p class="muted"><a href="/onboarding">Onboarding</a> · Settings</p>
    <h1>Onboarding settings</h1>
    <Message text={props.error} />
    <Message text={props.saved && !props.error ? 'Saved.' : null} ok />
    <form class="stack" method="post" action="/onboarding/settings">
      <div class="field">
        <label for="kickoff">Kickoff booking link (optional)</label>
        <input id="kickoff" name="kickoffUrl" value={props.kickoffUrl ?? ''} placeholder="https://cal.com/your-agency/kickoff" />
        <span class="help">Shown in the welcome email so the client can book the kickoff call.</span>
      </div>
      <div><button class="btn primary" type="submit">Save</button></div>
    </form>
    <section class="card stack">
      <h2>Start onboarding from a Tally form (optional)</h2>
      <p class="muted">In Tally, open your intake form, then <b>Integrations</b>, then <b>Webhooks</b>, and paste this address. Label the questions: client name, contact name, contact email, services, account manager, team, start date, notes.</p>
      <div class="row-between"><b>Webhook address</b><button class="btn" type="button" data-copy="hook">Copy</button></div>
      <div class="mono-block" id="hook">{props.webhookUrl}</div>
      <form method="post" action="/onboarding/settings/new-webhook"><button class="btn" type="submit">Make a new address</button></form>
      <span class="help">Making a new address stops the old one working.</span>
    </section>
    <script dangerouslySetInnerHTML={{ __html: `document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){navigator.clipboard.writeText(document.getElementById(b.getAttribute('data-copy')).textContent);b.textContent='Copied';});});` }} />
  </div>
);
