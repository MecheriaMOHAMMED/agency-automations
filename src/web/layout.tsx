// Page shell. Signed in: a sidebar with navigation, the user, contact and the light/dark/system toggle,
// and the page on the right. Signed out: one centered card. "Built by TheDarkHorse" sits in the footer.
import type { Child } from 'hono/jsx';
import type { Theme, User } from './auth.js';
import { BUILT_BY, CONTACT_EMAIL, contactHref } from './contact.js';
import { Icon, type IconName } from './icons.js';
import { CSS } from './styles.js';

export const APP_NAME = 'Agency automations';

export interface LayoutProps {
  title: string;
  theme: Theme;
  user?: User | null;
  current?: string;
  narrow?: boolean;
  children?: Child;
}

interface NavItem { href: string; label: string; icon: IconName; ownerOnly?: boolean }

const NAV_GROUPS: { head: string; items: NavItem[] }[] = [
  {
    head: 'Tools',
    items: [
      { href: '/', label: 'Home', icon: 'home' },
      { href: '/watcher', label: 'Watcher', icon: 'radar' },
      { href: '/reporting', label: 'Reports', icon: 'report' },
      { href: '/onboarding', label: 'Onboarding', icon: 'user-plus' },
    ],
  },
  {
    head: 'Workspace',
    items: [
      { href: '/clients', label: 'Clients', icon: 'users', ownerOnly: true },
      { href: '/setup', label: 'Setup', icon: 'list-check', ownerOnly: true },
      { href: '/connections', label: 'Connections', icon: 'plug', ownerOnly: true },
      { href: '/settings', label: 'Settings', icon: 'settings', ownerOnly: true },
    ],
  },
];

const initials = (name: string): string =>
  name.split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

const Brand = () => (
  <a class="brand" href="/">
    <span class="brand-mark" aria-hidden="true">AA</span>
    <span>{APP_NAME}</span>
  </a>
);

const ThemeToggle = (props: { theme: Theme }) => (
  <form class="theme" method="post" action="/prefs/theme" aria-label="Colour theme">
    {(['system', 'light', 'dark'] as const).map((t) => (
      <button type="submit" name="theme" value={t} aria-pressed={props.theme === t ? 'true' : 'false'}>
        {t === 'system' ? 'System' : t === 'light' ? 'Light' : 'Dark'}
      </button>
    ))}
  </form>
);

const Footer = (props: { theme: Theme }) => (
  <footer class="bottom">
    <div class="wrap">
      <span>{BUILT_BY}</span>
      <a href={contactHref()}>Contact TheDarkHorse · {CONTACT_EMAIL}</a>
      <ThemeToggle theme={props.theme} />
    </div>
  </footer>
);

const Head = (props: { title: string }) => (
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{`${props.title} · ${APP_NAME}`}</title>
    <style dangerouslySetInnerHTML={{ __html: CSS }} />
  </head>
);

export function Layout(props: LayoutProps) {
  const { user, theme } = props;
  const dataTheme = theme === 'system' ? undefined : theme;
  if (!user) {
    return (
      <html lang="en" data-theme={dataTheme}>
        <Head title={props.title} />
        <body class="auth">
          <header class="top"><div class="wrap narrow"><Brand /></div></header>
          <main><div class="wrap narrow"><div class="auth-card">{props.children}</div></div></main>
          <Footer theme={theme} />
        </body>
      </html>
    );
  }
  return (
    <html lang="en" data-theme={dataTheme}>
      <Head title={props.title} />
      <body>
        <div class="shell">
          <aside class="side">
            <Brand />
            <nav class="main" aria-label="Main">
              {NAV_GROUPS.map((g) => {
                const items = g.items.filter((n) => !n.ownerOnly || user.role === 'owner');
                return items.length === 0 ? null : (
                  <>
                    <span class="nav-head" aria-hidden="true">{g.head}</span>
                    {items.map((n) => (
                      <a href={n.href} aria-current={props.current === n.href ? 'page' : undefined}>
                        <Icon name={n.icon} />{n.label}
                      </a>
                    ))}
                  </>
                );
              })}
            </nav>
            <div class="side-foot">
              <a href={contactHref()}><Icon name="mail" />Contact TheDarkHorse</a>
              <div class="who">
                <span class="avatar" aria-hidden="true">{initials(user.name)}</span>
                <div>
                  <div class="who-name">{user.name}</div>
                  <form method="post" action="/logout">
                    <button class="btn link" type="submit">Sign out</button>
                  </form>
                </div>
              </div>
            </div>
          </aside>
          <div class="content">
            <main>
              <div class={props.narrow ? 'wrap narrow' : 'wrap'}>{props.children}</div>
            </main>
            <Footer theme={theme} />
          </div>
        </div>
      </body>
    </html>
  );
}

/** A plain-language error under a form. */
export const FormError = (props: { message?: string | null }) =>
  props.message ? <div class="error" role="alert">{props.message}</div> : null;
