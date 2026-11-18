// Optional: send the Slack JSON to an incoming webhook. Only when SLACK_WEBHOOK_URL is set.
// Never logs the URL. Posting to Slack is the only network write in this repo; nothing touches an ad account.
import type { SlackMessage } from './slack.js';

export type PostResult =
  | { sent: false; reason: string }
  | { sent: true; status: number }
  | { sent: false; status: number; reason: string };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
}>;

export async function postToSlack(
  message: SlackMessage,
  env: Record<string, string | undefined>,
  fetchImpl: FetchLike = fetch,
): Promise<PostResult> {
  const url = env.SLACK_WEBHOOK_URL?.trim();
  if (!url) return { sent: false, reason: 'SLACK_WEBHOOK_URL is not set; nothing was sent.' };
  if (!url.startsWith('https://')) return { sent: false, reason: 'SLACK_WEBHOOK_URL must be an https URL; nothing was sent.' };
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
    });
    return res.ok ? { sent: true, status: res.status } : { sent: false, status: res.status, reason: `Slack answered ${res.status}.` };
  } catch {
    return { sent: false, reason: 'Could not reach Slack; nothing was sent.' };
  }
}
