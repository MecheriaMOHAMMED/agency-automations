// The error catalogue: every code a connection can report, with the plain message and the exact fix.
// Wording comes from docs/SETUP_FLOW.md; keep the two in step. `{name}` placeholders are filled from params.
import { CONTACT_EMAIL } from '../web/contact.js';

export interface CatalogueEntry {
  message: string;
  fix: string;
}

export const ERRORS = {
  meta_token_invalid: {
    message: "Meta didn't accept this token.",
    fix: "Generate a new token (step 4) and paste the whole thing. It's usually more than 150 characters.",
  },
  meta_token_expired: {
    message: 'This token has expired.',
    fix: 'Generate a new token with expiry set to Never (step 4).',
  },
  meta_missing_ads_read: {
    message: "This token can't read ad results.",
    fix: 'Generate a new token and tick ads_read (step 4).',
  },
  meta_no_ad_accounts: {
    message: "This token can't see any ad accounts.",
    fix: 'In Business settings, open System users, then Assign assets. Tick your ad accounts with View performance (step 3).',
  },
  meta_rate_limited: {
    message: 'Meta asked the app to slow down.',
    fix: 'Nothing to do. Test again in a few minutes.',
  },
  slack_invalid_auth: {
    message: "Slack didn't accept this token.",
    fix: 'Copy the Bot User OAuth Token (starts with xoxb-) from OAuth & Permissions (step 3).',
  },
  slack_bad_signing_secret: {
    message: "This doesn't look like a Slack signing secret.",
    fix: 'Open Basic Information, then App credentials. Next to Signing Secret click Show, and copy all 32 characters (step 4).',
  },
  slack_not_in_channel: {
    message: "The app isn't in #{channel}, and it's private.",
    fix: 'In Slack, open #{channel} and type /invite @Agency automations. Then test again.',
  },
  slack_channel_missing: {
    message: "The channel #{channel} can't be found.",
    fix: 'Pick the channel again from the list.',
  },
  slack_missing_scope: {
    message: 'The Slack app is missing a permission: {scope}.',
    fix: 'Click Create Slack app again to update it, then reinstall it (step 2).',
  },
  unknown: {
    message: 'Something went wrong while {action}. Nothing was changed.',
    fix: `Try again in a minute. If it happens again, contact TheDarkHorse at ${CONTACT_EMAIL}.`,
  },
} as const satisfies Record<string, CatalogueEntry>;

export type ErrorCode = keyof typeof ERRORS;

const fill = (text: string, params: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => params[k] ?? m);

/** The plain message and fix for a code. */
export function describeError(code: ErrorCode, params: Record<string, string> = {}): CatalogueEntry {
  const e = ERRORS[code];
  return { message: fill(e.message, params), fix: fill(e.fix, params) };
}
