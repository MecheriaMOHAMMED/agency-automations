// Client slugs and Slack channel names (docs/specs/03, "Naming"). Pure.
// Lowercase, hyphens, ASCII only, at most 40 characters, legal suffixes dropped:
// "Bright Dental Group, LLC" becomes "bright-dental-group".

// "Co" and "AS" are left out on purpose: "Ledger & Co" must stay "ledger-and-co", not "ledger-and".
const LEGAL_SUFFIXES = [
  'llc', 'l.l.c.', 'inc', 'inc.', 'incorporated', 'ltd', 'ltd.', 'limited', 'corp', 'corp.', 'corporation',
  'gmbh', 'ag', 'sa', 's.a.', 'sarl', 's.a.r.l.', 'sas', 'bv', 'b.v.', 'nv', 'plc', 'pty', 'srl', 'spa', 'oy', 'eurl', 'llp',
];

export const MAX_SLUG = 40;

export function clientSlug(name: string): string {
  let s = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  // Drop legal suffixes at the end, repeatedly ("Acme Holdings Pty Ltd").
  for (let changed = true; changed;) {
    changed = false;
    const trimmed = s.replace(/[\s,]+$/, '');
    for (const suffix of LEGAL_SUFFIXES.sort((a, b) => b.length - a.length)) {
      if (trimmed.endsWith(` ${suffix}`) || trimmed.endsWith(`,${suffix}`)) {
        s = trimmed.slice(0, trimmed.length - suffix.length);
        changed = true;
        break;
      }
    }
  }
  const out = s
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/, '');
  return out || 'client';
}

/** Slack channel name for a client: client-<slug>, within Slack's 80-character limit. */
export const channelName = (slug: string, n = 1): string => `client-${slug}${n > 1 ? `-${n}` : ''}`;

const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.fr', 'hotmail.com', 'hotmail.fr', 'outlook.com', 'live.com', 'icloud.com',
  'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'yandex.com', 'mail.com', 'orange.fr', 'free.fr',
]);

/** The contact's company domain, or null for free email providers (which say nothing about duplicates). */
export function companyDomain(email: string): string | null {
  const d = email.trim().toLowerCase().split('@')[1] ?? '';
  return d && !FREE_MAIL.has(d) ? d : null;
}
