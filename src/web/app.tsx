// HTTP routes. Built by createApp so tests can drive it with app.request() and an injected clock.
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Child } from 'hono/jsx';
import type { Db } from '../store/db.js';
import { schemaVersion } from '../store/migrate.js';
import { CURRENCIES, getMainAgency, saveMainAgency, timezones } from './agency.js';
import {
  acceptInvite, createInvite, createOwner, createSession, endSession, hasOwner, inviteIsValid, listUsers, login,
  SESSION_DAYS, setTheme, userForSession, type Theme, type User,
} from './auth.js';
import type { FetchLike } from '../connections/types.js';
import { Layout } from './layout.js';
import { registerToolRoutes, toolReadiness } from './routes-tools.js';
import { registerWatcherRoutes } from './routes-watcher.js';
import { registerReportingRoutes } from './routes-reporting.js';
import { registerOnboardingRoutes } from './routes-onboarding.js';
import type { TransportFactory } from '../outputs/email.js';
import { ensureDefaultRules } from '../watcher/rules-config.js';
import { fontBytes } from './fonts.js';
import {
  AgencySetupPage, HomePage, InvitePage, LoginPage, NotFoundPage, OwnerSetupPage, ProblemPage, TeamPage,
  type BootProblem,
} from './pages.js';

export interface AppDeps {
  /** Null when the database could not be reached at boot. */
  db: Db | null;
  bootProblem: BootProblem | null;
  now: () => Date;
  /** APP_SECRET, for the settings vault. Required unless there is a boot problem. */
  appSecret?: string;
  /** HTTP client for external services; tests pass recorded fixtures. */
  fetch?: FetchLike;
  /** Email transport; tests pass a fake so nothing is really sent. */
  mail?: TransportFactory;
  /** Wait between onboarding retries; tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
}

type Env = { Variables: { user: User | null; theme: Theme } };

const SESSION_COOKIE = 'sid';
const THEME_COOKIE = 'theme';
const THEMES: Theme[] = ['system', 'light', 'dark'];

const isHttps = (c: Context): boolean =>
  c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:';

const field = (body: Record<string, unknown>, name: string): string => {
  const v = body[name];
  return typeof v === 'string' ? v : '';
};

export function createApp(deps: AppDeps): Hono<Env> {
  const app = new Hono<Env>();

  const render = (c: Context<Env>, title: string, body: Child, opts: { status?: number; current?: string; narrow?: boolean } = {}) =>
    c.html(
      `<!doctype html>${(
        <Layout title={title} theme={c.get('theme') ?? 'system'} user={c.get('user') ?? null} current={opts.current} narrow={opts.narrow}>
          {body}
        </Layout>
      ).toString()}`,
      (opts.status ?? 200) as 200,
    );

  const startSession = async (c: Context<Env>, userId: string) => {
    const token = await createSession(deps.db!, userId, deps.now());
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'Lax', path: '/', secure: isHttps(c), maxAge: SESSION_DAYS * 86_400,
    });
  };

  // The bundled typefaces. Public and cached for a year: the file names change if the fonts do.
  app.get('/fonts/:name', (c) => {
    const bytes = fontBytes(c.req.param('name'));
    if (!bytes) return c.notFound();
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=31536000, immutable' });
  });

  // Health is always reachable so the platform keeps the app up and the user can see the fix page.
  app.get('/health', async (c) => {
    let schema: number | null = null;
    if (deps.db) {
      try {
        schema = await schemaVersion(deps.db);
      } catch {
        schema = null;
      }
    }
    return c.json({ ok: deps.bootProblem === null && schema !== null, problem: deps.bootProblem, schema });
  });

  // Theme from the cookie for everyone; the signed-in user's saved choice wins below.
  app.use('*', async (c, next) => {
    const t = getCookie(c, THEME_COOKIE) as Theme | undefined;
    c.set('theme', t && THEMES.includes(t) ? t : 'system');
    c.set('user', null);
    await next();
  });

  // A boot problem blocks every page with the plain fix.
  app.use('*', async (c, next) => {
    if (deps.bootProblem || !deps.db) {
      return render(c, 'Setup needs one fix', <ProblemPage problem={deps.bootProblem ?? 'db_unreachable'} />, { status: 503, narrow: true });
    }
    await next();
  });

  // Reject cross-site form posts.
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = c.req.header('origin');
      if (origin && new URL(origin).host !== new URL(c.req.url).host && origin !== 'null') {
        return c.text('Cross-site request blocked.', 403);
      }
    }
    await next();
  });

  app.use('*', async (c, next) => {
    const user = await userForSession(deps.db!, getCookie(c, SESSION_COOKIE), deps.now());
    c.set('user', user);
    // Remember the app's public address from the owner's own visits, for links in Slack messages.
    if (user?.role === 'owner' && c.req.method === 'GET') {
      const u = new URL(c.req.url);
      const host = c.req.header('x-forwarded-host') ?? u.host;
      const origin = `${isHttps(c) ? 'https' : u.protocol.replace(':', '')}://${host}`;
      await deps.db!.query(`UPDATE agency SET app_url = $1 WHERE id = 'main' AND app_url IS DISTINCT FROM $1`, [origin]);
    }
    if (user) c.set('theme', user.theme);
    await next();
  });

  const db = () => deps.db!;

  app.post('/prefs/theme', async (c) => {
    const theme = field(await c.req.parseBody(), 'theme') as Theme;
    if (THEMES.includes(theme)) {
      setCookie(c, THEME_COOKIE, theme, { path: '/', sameSite: 'Lax', secure: isHttps(c), maxAge: 365 * 86_400 });
      const user = c.get('user');
      if (user) await setTheme(db(), user.id, theme);
    }
    const back = c.req.header('referer');
    return c.redirect(back && new URL(back).host === new URL(c.req.url).host ? new URL(back).pathname : '/', 303);
  });

  app.get('/', async (c) => {
    if (!(await hasOwner(db()))) return c.redirect('/setup/owner', 303);
    const user = c.get('user');
    if (!user) return c.redirect('/login', 303);
    const agency = await getMainAgency(db());
    if (!agency) return user.role === 'owner' ? c.redirect('/setup/agency', 303) : render(c, 'Almost ready', <NotFoundPage />);
    return render(c, 'Home', <HomePage user={user} agency={agency} readiness={await toolReadiness(db())} />, { current: '/' });
  });

  app.get('/setup/owner', async (c) => {
    if (await hasOwner(db())) return c.redirect('/login', 303);
    return render(c, 'Create the owner account', <OwnerSetupPage values={{}} />, { narrow: true });
  });

  app.post('/setup/owner', async (c) => {
    const body = await c.req.parseBody();
    const input = { name: field(body, 'name'), email: field(body, 'email'), password: field(body, 'password') };
    const result = await createOwner(db(), input, deps.now());
    if (!result.ok) {
      if (await hasOwner(db())) return c.redirect('/login', 303);
      return render(c, 'Create the owner account', <OwnerSetupPage error={result.error} values={input} />, { status: 400, narrow: true });
    }
    await startSession(c, result.value.id);
    return c.redirect('/setup/agency', 303);
  });

  const requireOwner = async (c: Context<Env>): Promise<Response | null> => {
    const user = c.get('user');
    if (!user) return c.redirect('/login', 303);
    if (user.role !== 'owner') return render(c, 'Owner only', <NotFoundPage />, { status: 403 });
    return null;
  };

  app.get('/setup/agency', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const agency = await getMainAgency(db());
    return render(c, 'About your agency',
      <AgencySetupPage values={agency ?? {}} timezones={timezones()} currencies={CURRENCIES} />, { narrow: true });
  });

  app.post('/setup/agency', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const body = await c.req.parseBody();
    const input = {
      name: field(body, 'name'), timezone: field(body, 'timezone'),
      currency: field(body, 'currency'), checkTime: field(body, 'checkTime'),
    };
    const problem = await saveMainAgency(db(), input);
    if (!problem) await ensureDefaultRules(db());
    if (problem) {
      return render(c, 'About your agency',
        <AgencySetupPage error={problem} values={input} timezones={timezones()} currencies={CURRENCIES} />, { status: 400, narrow: true });
    }
    return c.redirect('/', 303);
  });

  app.get('/login', async (c) => {
    if (!(await hasOwner(db()))) return c.redirect('/setup/owner', 303);
    if (c.get('user')) return c.redirect('/', 303);
    return render(c, 'Sign in', <LoginPage />, { narrow: true });
  });

  app.post('/login', async (c) => {
    const body = await c.req.parseBody();
    const email = field(body, 'email');
    const result = await login(db(), email, field(body, 'password'), deps.now());
    if (!result.ok) return render(c, 'Sign in', <LoginPage error={result.error} email={email} />, { status: 401, narrow: true });
    setCookie(c, SESSION_COOKIE, result.value.token, {
      httpOnly: true, sameSite: 'Lax', path: '/', secure: isHttps(c), maxAge: SESSION_DAYS * 86_400,
    });
    return c.redirect('/', 303);
  });

  app.post('/logout', async (c) => {
    await endSession(db(), getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.redirect('/login', 303);
  });

  app.get('/team', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    return render(c, 'Team', <TeamPage users={await listUsers(db())} />, { current: '/team' });
  });

  app.post('/team/invite', async (c) => {
    const blocked = await requireOwner(c);
    if (blocked) return blocked;
    const invite = await createInvite(db(), c.get('user')!, deps.now());
    const link = invite.ok ? `${new URL(c.req.url).origin.replace(/^http:/, isHttps(c) ? 'https:' : 'http:')}/invite/${invite.value}` : null;
    return render(c, 'Team', <TeamPage users={await listUsers(db())} inviteLink={link} error={invite.ok ? null : invite.error} />, { current: '/team' });
  });

  app.get('/invite/:token', async (c) => {
    const token = c.req.param('token');
    const valid = await inviteIsValid(db(), token, deps.now());
    return render(c, 'Join your team', <InvitePage token={token} valid={valid} values={{}} />, { status: valid ? 200 : 410, narrow: true });
  });

  app.post('/invite/:token', async (c) => {
    const token = c.req.param('token');
    const body = await c.req.parseBody();
    const input = { name: field(body, 'name'), email: field(body, 'email'), password: field(body, 'password') };
    const result = await acceptInvite(db(), token, input, deps.now());
    if (!result.ok) {
      const valid = await inviteIsValid(db(), token, deps.now());
      return render(c, 'Join your team', <InvitePage token={token} valid={valid} error={result.error} values={input} />, { status: 400, narrow: true });
    }
    await startSession(c, result.value.id);
    return c.redirect('/', 303);
  });

  const toolCtx = {
    db: deps.db!,
    appSecret: deps.appSecret ?? '',
    now: deps.now,
    fetch: deps.fetch ?? ((url, init) => fetch(url, init)),
    render,
    requireOwner,
    field,
    origin: (c: Context<Env>) => {
      const u = new URL(c.req.url);
      const host = c.req.header('x-forwarded-host') ?? u.host;
      return `${isHttps(c) ? 'https' : u.protocol.replace(':', '')}://${host}`;
    },
    ...(deps.mail ? { mail: deps.mail } : {}),
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  };
  registerToolRoutes(app, toolCtx);
  registerWatcherRoutes(app, toolCtx);
  registerReportingRoutes(app, toolCtx);
  registerOnboardingRoutes(app, toolCtx);

  app.notFound((c) => render(c, 'Page not found', <NotFoundPage />, { status: 404, narrow: true }));

  // Never show a raw error. The detail goes to the server log only.
  app.onError((err, c) => {
    console.error('[web] unhandled error:', err instanceof Error ? err.message : String(err));
    return c.html(
      `<!doctype html>${(
        <Layout title="Something went wrong" theme={c.get('theme') ?? 'system'} narrow>
          <div class="stack">
            <h1>Something went wrong</h1>
            <div class="notice" role="alert">
              <strong>Nothing was changed.</strong>
              <span>Try again in a minute. If it happens again, contact TheDarkHorse at mohammed@thedarkhorse.dev.</span>
            </div>
          </div>
        </Layout>
      ).toString()}`,
      500,
    );
  });

  return app;
}
