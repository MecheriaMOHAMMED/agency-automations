// Page bodies. Wording follows docs/SETUP_FLOW.md and docs/DESIGN.md: sentence case, plain, no exclamation marks.
import type { AgencySettings } from './agency.js';
import type { User } from './auth.js';
import { MIN_PASSWORD_LENGTH } from './auth.js';
import { CONTACT_EMAIL } from './contact.js';
import { Icon } from './icons.js';
import { FormError } from './layout.js';

export type BootProblem = 'secret_missing' | 'secret_changed' | 'db_unreachable';

export const BOOT_PROBLEMS: Record<BootProblem, { message: string; fix: string }> = {
  secret_missing: {
    message: "This app is missing its secret key, so it can't protect your passwords.",
    fix: 'In Railway, open the app, then Variables. Add APP_SECRET and click Generate. Then redeploy.',
  },
  secret_changed: {
    message: "The secret key changed, so saved keys can't be read.",
    fix: 'Put the old APP_SECRET back in Railway, under Variables. If it is lost, open Connections and enter each key again.',
  },
  db_unreachable: {
    message: "The app can't reach its database.",
    fix: 'In Railway, check that the Postgres service is running, then redeploy the app.',
  },
};

export const ProblemPage = (props: { problem: BootProblem }) => {
  const p = BOOT_PROBLEMS[props.problem];
  return (
    <div class="stack">
      <h1>Setup needs one fix</h1>
      <div class="notice" role="alert">
        <strong>{p.message}</strong>
        <span>{p.fix}</span>
      </div>
      <p class="muted">Still stuck? Contact TheDarkHorse at {CONTACT_EMAIL}.</p>
    </div>
  );
};

const AccountFields = (props: { values: { name?: string; email?: string } }) => (
  <>
    <div class="field">
      <label for="name">Your name</label>
      <input id="name" name="name" autocomplete="name" required value={props.values.name ?? ''} />
    </div>
    <div class="field">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required placeholder="name@agency.com" value={props.values.email ?? ''} />
    </div>
    <div class="field">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="new-password" required minlength={MIN_PASSWORD_LENGTH} />
      <span class="help">At least {MIN_PASSWORD_LENGTH} characters.</span>
    </div>
  </>
);

export const OwnerSetupPage = (props: { error?: string | null; values: { name?: string; email?: string } }) => (
  <div class="stack">
    <h1>Create the owner account</h1>
    <p class="lead">You'll use this to sign in and set up your tools. You can invite your team later.</p>
    <form class="stack" method="post" action="/setup/owner">
      <FormError message={props.error} />
      <AccountFields values={props.values} />
      <button class="btn primary" type="submit">Create account</button>
    </form>
  </div>
);

export const AgencySetupPage = (props: {
  error?: string | null; values: Partial<AgencySettings>; timezones: string[]; currencies: string[];
}) => (
  <div class="stack">
    <h1>About your agency</h1>
    <p class="lead">Used for dates, money and when the morning check runs.</p>
    <form class="stack" method="post" action="/setup/agency">
      <FormError message={props.error} />
      <div class="field">
        <label for="agency-name">Agency name</label>
        <input id="agency-name" name="name" required value={props.values.name ?? ''} />
      </div>
      <div class="field">
        <label for="timezone">Timezone</label>
        <select id="timezone" name="timezone" required>
          {props.timezones.map((tz) => <option value={tz} selected={tz === props.values.timezone}>{tz}</option>)}
        </select>
        <span class="help">Filled in from your browser. Change it if your agency works in another timezone.</span>
      </div>
      <div class="field">
        <label for="currency">Currency</label>
        <select id="currency" name="currency" required>
          {props.currencies.map((c) => <option value={c} selected={c === (props.values.currency ?? 'USD')}>{c}</option>)}
        </select>
      </div>
      <div class="field">
        <label for="check-time">Morning check time</label>
        <input id="check-time" name="checkTime" type="time" required value={props.values.checkTime ?? '07:00'} />
        <span class="help">When the watcher checks your accounts each day, in your timezone.</span>
      </div>
      <button class="btn primary" type="submit">Save and continue</button>
    </form>
    {props.values.timezone ? null : (
      <script dangerouslySetInnerHTML={{
        __html: `try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone;var s=document.getElementById('timezone');for(var i=0;i<s.options.length;i++){if(s.options[i].value===tz){s.selectedIndex=i;break;}}}catch(e){}`,
      }} />
    )}
  </div>
);

export const LoginPage = (props: { error?: string | null; email?: string }) => (
  <div class="stack">
    <h1>Sign in</h1>
    <form class="stack" method="post" action="/login">
      <FormError message={props.error} />
      <div class="field">
        <label for="email">Email</label>
        <input id="email" name="email" type="email" autocomplete="email" required value={props.email ?? ''} />
      </div>
      <div class="field">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required />
      </div>
      <button class="btn primary" type="submit">Sign in</button>
    </form>
    <p class="muted">Forgot your password? Ask your agency owner, or contact TheDarkHorse at {CONTACT_EMAIL}.</p>
  </div>
);

export const HomePage = (props: { user: User; agency: AgencySettings; readiness: { watcher: boolean; reporting: boolean; onboarding: boolean } }) => {
  const owner = props.user.role === 'owner';
  const tools = [
    { icon: 'radar' as const, name: 'Morning watcher', text: 'Flags ad sets that break your rules, in one digest each morning.', ready: props.readiness.watcher, href: '/watcher' },
    { icon: 'report' as const, name: 'Client reporting', text: 'Drafts weekly or monthly reports for you to approve and send.', ready: props.readiness.reporting, href: '/reporting' },
    { icon: 'user-plus' as const, name: 'Onboarding', text: 'Sets up the folder, task list, channel and welcome email for a new client.', ready: props.readiness.onboarding, href: '/onboarding' },
  ];
  return (
    <div class="stack">
      <div>
        <h1>{props.agency.name}</h1>
        <p class="lead">Signed in as {props.user.name}. Timezone {props.agency.timezone}, currency {props.agency.currency}, morning check at <span class="fig">{props.agency.checkTime}</span>.</p>
      </div>
      <section class="grid" aria-label="Tools">
        {tools.map((t) => (
          <div class="card tool">
            <span class="tool-icon"><Icon name={t.icon} /></span>
            <h2>{t.name}</h2>
            <p>{t.text}</p>
            <div class="row-between">
              <span class="status"><span class={t.ready ? 'dot on' : 'dot'} aria-hidden="true" />{t.ready ? 'Ready' : 'Not set up yet'}</span>
              {t.ready ? <a class="open" href={t.href}>Open →</a> : owner ? <a class="open" href="/setup">Set up →</a> : null}
            </div>
          </div>
        ))}
      </section>
      {owner && !(props.readiness.watcher && props.readiness.reporting) ? <p><a class="btn primary" href="/setup">Continue setup</a></p> : null}
    </div>
  );
};

export const TeamPage = (props: { users: User[]; inviteLink?: string | null; error?: string | null }) => (
  <div class="stack">
    <h1>Team</h1>
    <p class="lead">Members can read digests, acknowledge alerts and approve reports. Only the owner changes setup.</p>
    <table>
      <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th></tr></thead>
      <tbody>
        {props.users.map((u) => (
          <tr><td>{u.name}</td><td>{u.email}</td><td>{u.role === 'owner' ? 'Owner' : 'Member'}</td></tr>
        ))}
      </tbody>
    </table>
    <FormError message={props.error} />
    {props.inviteLink ? (
      <div class="card stack">
        <h2>Invite link</h2>
        <p>Send this link to the person you're inviting. It works once and expires in 7 days.</p>
        <div class="mono-block">{props.inviteLink}</div>
      </div>
    ) : (
      <form method="post" action="/team/invite">
        <button class="btn" type="submit">Create invite link</button>
      </form>
    )}
  </div>
);

export const InvitePage = (props: { token: string; valid: boolean; error?: string | null; values: { name?: string; email?: string } }) =>
  props.valid ? (
    <div class="stack">
      <h1>Join your team</h1>
      <p class="lead">Create your account to see digests and reports.</p>
      <form class="stack" method="post" action={`/invite/${props.token}`}>
        <FormError message={props.error} />
        <AccountFields values={props.values} />
        <button class="btn primary" type="submit">Create account</button>
      </form>
    </div>
  ) : (
    <div class="stack">
      <h1>This invite link doesn't work</h1>
      <div class="notice" role="alert">
        <strong>It has expired or was already used.</strong>
        <span>Ask your agency owner for a new link.</span>
      </div>
    </div>
  );

export const NotFoundPage = () => (
  <div class="stack">
    <h1>Page not found</h1>
    <p><a href="/">Go to the home page</a></p>
  </div>
);
