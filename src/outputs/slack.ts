// Slack Web API (bot token). Phase 8: the generated app manifest link, token check, channel list and
// test message. Posting digests and handling buttons arrive in Phase 9.
import { fail, type FetchLike, type TestResult } from '../connections/types.js';

export const SLACK_API = 'https://slack.com/api';
export const SLACK_APP_NAME = 'Agency automations';
export const SLACK_BOT_SCOPES = ['chat:write', 'channels:join', 'channels:manage', 'channels:read', 'groups:read', 'users:read', 'users:read.email'];
export const TEST_MESSAGE = 'Test message from your agency automations.';

export interface SlackChannel {
  id: string;
  name: string;
  isPrivate: boolean;
}

/** A Slack app manifest with this instance's interactivity URL already filled in. */
export function slackManifest(appOrigin: string): Record<string, unknown> {
  return {
    display_information: {
      name: SLACK_APP_NAME,
      description: 'Morning digests, report approvals and client onboarding. Built by TheDarkHorse.',
      background_color: '#18181b',
    },
    features: { bot_user: { display_name: SLACK_APP_NAME, always_online: false } },
    oauth_config: { scopes: { bot: SLACK_BOT_SCOPES } },
    settings: {
      interactivity: { is_enabled: true, request_url: `${appOrigin}/slack/actions` },
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

/** "Create Slack app" link that opens Slack's new-app screen with the manifest pre-filled. */
export const slackManifestUrl = (appOrigin: string): string =>
  `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(appOrigin)))}`;

export function validateSigningSecret(secret: string): TestResult | null {
  return /^[a-f0-9]{32}$/i.test(secret.trim()) ? null : fail('slack_bad_signing_secret');
}

interface SlackResponse {
  ok: boolean;
  error?: string;
  needed?: string;
  team?: string;
  user_id?: string;
  channels?: { id: string; name: string; is_private?: boolean; is_archived?: boolean }[];
  response_metadata?: { next_cursor?: string };
}

const AUTH_ERRORS = new Set(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'no_permission']);

/** Maps a Slack `ok: false` response to a catalogue result, or null when it isn't one we know. */
export function mapSlackError(body: SlackResponse, channel = ''): TestResult | null {
  if (body.ok || !body.error) return null;
  if (AUTH_ERRORS.has(body.error)) return fail('slack_invalid_auth');
  if (body.error === 'missing_scope') return fail('slack_missing_scope', { scope: body.needed ?? 'unknown' });
  if (body.error === 'not_in_channel' || body.error === 'is_private' || body.error === 'method_not_supported_for_channel_type') {
    return fail('slack_not_in_channel', { channel });
  }
  if (body.error === 'channel_not_found' || body.error === 'is_archived') return fail('slack_channel_missing', { channel });
  return null;
}

async function call(fetchImpl: FetchLike, token: string, method: string, payload?: Record<string, unknown>): Promise<SlackResponse> {
  const init: RequestInit = payload
    ? {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
      }
    : { method: 'GET', headers: { Authorization: `Bearer ${token}` } };
  const res = await fetchImpl(`${SLACK_API}/${method}`, init);
  if (!res.ok) throw new Error(`Slack returned HTTP ${res.status}`);
  return (await res.json()) as SlackResponse;
}

/** Checks the bot token. */
export async function testSlackToken(token: string, fetchImpl: FetchLike): Promise<TestResult> {
  if (!token.trim().startsWith('xoxb-')) return fail('slack_invalid_auth');
  const body = await call(fetchImpl, token.trim(), 'auth.test', {});
  const mapped = mapSlackError(body);
  if (mapped) return mapped;
  if (!body.ok) throw new Error(`Slack auth.test failed: ${body.error}`);
  return { ok: true, summary: `Connected to the ${body.team ?? 'Slack'} workspace.`, details: { team: body.team, botUserId: body.user_id } };
}

/** Public and private channels the bot can see, by name. */
export async function listSlackChannels(token: string, fetchImpl: FetchLike): Promise<SlackChannel[] | TestResult> {
  const channels: SlackChannel[] = [];
  let cursor = '';
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ types: 'public_channel,private_channel', exclude_archived: 'true', limit: '200' });
    if (cursor) q.set('cursor', cursor);
    const body = await call(fetchImpl, token, `conversations.list?${q.toString()}`);
    const mapped = mapSlackError(body);
    if (mapped) return mapped;
    if (!body.ok) throw new Error(`Slack conversations.list failed: ${body.error}`);
    for (const c of body.channels ?? []) channels.push({ id: c.id, name: c.name, isPrivate: !!c.is_private });
    cursor = body.response_metadata?.next_cursor ?? '';
    if (!cursor) break;
  }
  return channels.sort((a, b) => a.name.localeCompare(b.name));
}

/** Joins the channel when public, then posts the test message. */
export async function testSlackPost(token: string, channel: SlackChannel, fetchImpl: FetchLike): Promise<TestResult> {
  if (!channel.isPrivate) {
    const joined = await call(fetchImpl, token, 'conversations.join', { channel: channel.id });
    const mapped = mapSlackError(joined, channel.name);
    if (mapped) return mapped;
  }
  const posted = await call(fetchImpl, token, 'chat.postMessage', { channel: channel.id, text: TEST_MESSAGE });
  const mapped = mapSlackError(posted, channel.name);
  if (mapped) return mapped;
  if (!posted.ok) throw new Error(`Slack chat.postMessage failed: ${posted.error}`);
  return { ok: true, summary: `Posted a test message in #${channel.name}.`, details: { channelId: channel.id, channelName: channel.name, channelPrivate: channel.isPrivate } };
}
