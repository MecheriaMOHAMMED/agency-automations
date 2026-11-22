// Page shell: header with navigation, main content, footer with the TheDarkHorse mark, contact and
// the light/dark/system toggle.
import type { Child } from 'hono/jsx';
import type { Theme, User } from './auth.js';
import { BUILT_BY, CONTACT_EMAIL, contactHref } from './contact.js';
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

const NAV: { href: string; label: string; ownerOnly?: boolean }[] = [
  { href: '/', label: 'Home' },
  { href: '/watcher', label: 'Watcher' },
  { href: '/reporting', label: 'Reports' },
  { href: '/onboarding', label: 'Onboarding' },
  { href: '/clients', label: 'Clients', ownerOnly: true },
  { href: '/setup', label: 'Setup', ownerOnly: true },
  { href: '/connections', label: 'Connections', ownerOnly: true },
  { href: '/settings', label: 'Settings', ownerOnly: true },
];

export function Layout(props: LayoutProps) {
  const { user, theme } = props;
  return (
    <html lang="en" data-theme={theme === 'system' ? undefined : theme}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${props.title} · ${APP_NAME}`}</title>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
      </head>
      <body>
        <header class="top">
          <div class="wrap">
            <a class="brand" href="/">{APP_NAME}</a>
            {user ? (
              <nav class="main" aria-label="Main">
                {NAV.filter((n) => !n.ownerOnly || user.role === 'owner').map((n) => (
                  <a href={n.href} aria-current={props.current === n.href ? 'page' : undefined}>{n.label}</a>
                ))}
                <a href={contactHref()}>Contact TheDarkHorse</a>
                <form method="post" action="/logout" style="display:inline">
                  <button class="btn link" type="submit">Sign out</button>
                </form>
              </nav>
            ) : null}
          </div>
        </header>
        <main>
          <div class={props.narrow ? 'wrap narrow' : 'wrap'}>{props.children}</div>
        </main>
        <footer class="bottom">
          <div class="wrap">
            <span>{BUILT_BY}</span>
            <a href={contactHref()}>Contact TheDarkHorse · {CONTACT_EMAIL}</a>
            <form class="theme" method="post" action="/prefs/theme" aria-label="Colour theme">
              {(['system', 'light', 'dark'] as const).map((t) => (
                <button type="submit" name="theme" value={t} aria-pressed={theme === t ? 'true' : 'false'}>
                  {t === 'system' ? 'System' : t === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </form>
          </div>
        </footer>
      </body>
    </html>
  );
}

/** A plain-language error under a form. */
export const FormError = (props: { message?: string | null }) =>
  props.message ? <div class="error" role="alert">{props.message}</div> : null;
