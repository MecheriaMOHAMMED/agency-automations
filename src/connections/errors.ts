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
  gads_no_data_yet: {
    message: 'Nothing has arrived from Google Ads yet.',
    fix: 'In the script, click Run. If it shows an error, click Copy script again and replace the script.',
  },
  gads_bad_secret: {
    message: 'Google Ads sent data with the wrong key.',
    fix: "Click Copy script again and replace the script. It contains this app's current key.",
  },
  gads_stale: {
    message: "Google Ads hasn't sent yesterday's results.",
    fix: 'In Google Ads, open Scripts. Check the script runs Daily and its last run has no errors.',
  },
  csv_missing_column: {
    message: 'The file has no column for {field}.',
    fix: 'Pick the column for {field}, or add one to the file.',
  },
  csv_bad_date: {
    message: 'Row {row} has a date the app can’t read: "{value}".',
    fix: 'Use dates like 2026-11-15.',
  },
  csv_bad_number: {
    message: 'Row {row} has "{value}" where a number belongs.',
    fix: 'Remove text from that cell. Plain numbers like 1234.50 work.',
  },
  csv_empty: {
    message: 'This file has no rows.',
    fix: 'Export the report again with at least one day of results, then upload it.',
  },
  smtp_auth_failed: {
    message: 'The email provider rejected the login.',
    fix: 'For Gmail, use an app password (step 2), not your normal password.',
  },
  smtp_unreachable: {
    message: "The app can't reach the email server.",
    fix: "Check the host and port. For Gmail they're filled in for you.",
  },
  smtp_2fa_off: {
    message: 'Gmail app passwords need 2-Step Verification.',
    fix: 'Turn on 2-Step Verification (step 1), then create the app password.',
  },
  ai_invalid_key: {
    message: "The AI provider didn't accept this key.",
    fix: 'Create a new key and paste the whole thing.',
  },
  ai_model_missing: {
    message: "That model isn't available on your account.",
    fix: 'Pick another model, or type the model name exactly as your provider shows it.',
  },
  ai_quota: {
    message: 'Your AI account is out of credit or over its limit.',
    fix: 'Add credit with your provider, or switch provider. Reports keep going as numbers only.',
  },
  google_bad_key_file: {
    message: "This isn't a Google service account key file.",
    fix: 'Download it again from Keys, then Add key, then JSON (step 4), and drop that file here.',
  },
  google_api_disabled: {
    message: 'The {api} is turned off in your Google Cloud project.',
    fix: 'Click Enable {api} (step 2), wait a minute, and test again.',
  },
  ga4_no_access: {
    message: "The app can't read GA4 property {property}.",
    fix: 'In Google Analytics, open Admin, then Property access management. Add the email shown here as Viewer (step 5), and check the Property ID.',
  },
  drive_not_shared_drive: {
    message: "This link isn't a Shared drive. The app needs one to create files.",
    fix: 'Use a Shared drive (Google Workspace). In Drive, open Shared drives, then New, then share it (step 6).',
  },
  drive_no_access: {
    message: "The app can't add files to this Shared drive.",
    fix: 'In the Shared drive, open Manage members and add the email shown here as Content manager (step 6).',
  },
  clickup_invalid_token: {
    message: "ClickUp didn't accept this token.",
    fix: 'Generate a new token in ClickUp: your avatar, then Settings, then Apps, then API Token (step 1). It starts with pk_.',
  },
  clickup_no_space: {
    message: "The token can't see the chosen Space.",
    fix: 'Pick another Space, or ask a ClickUp admin to add you to it.',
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
