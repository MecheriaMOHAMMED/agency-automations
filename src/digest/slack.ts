// Slack Block Kit JSON. Buttons carry action ids for later interactivity; nothing handles them in this build.
import {
  DID_NOT_RUN,
  failedLine,
  failedReason,
  footerLines,
  SAMPLE_LABEL,
  summaryLine,
  type Digest,
  type DigestItem,
} from './model.js';

export type SlackBlock = Record<string, unknown>;

export interface SlackMessage {
  /** Plain fallback for notifications. */
  text: string;
  blocks: SlackBlock[];
}

/** Slack mrkdwn needs &, < and > escaped. */
export const escapeMrkdwn = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const section = (text: string): SlackBlock => ({ type: 'section', text: { type: 'mrkdwn', text } });
const context = (text: string): SlackBlock => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] });
const divider: SlackBlock = { type: 'divider' };

const button = (label: string, actionId: string, value: string): SlackBlock => ({
  type: 'button',
  text: { type: 'plain_text', text: label },
  action_id: actionId,
  value,
});

function itemBlocks(i: DigestItem): SlackBlock[] {
  return [
    section(`*${escapeMrkdwn(i.category)}* · ${escapeMrkdwn(i.subject)}  \`${i.alertId}\`\n${escapeMrkdwn(i.headline)}`),
    {
      type: 'actions',
      block_id: `alert:${i.alertId}`,
      elements: [
        button('Acknowledge', `ack:${i.alertId}`, i.alertId),
        button('Snooze 1 day', `snooze1:${i.alertId}`, i.alertId),
        button('Snooze 3 days', `snooze3:${i.alertId}`, i.alertId),
        button('Snooze 7 days', `snooze7:${i.alertId}`, i.alertId),
      ],
    },
  ];
}

export function renderSlack(d: Digest): SlackMessage {
  const blocks: SlackBlock[] = [];
  let text: string;

  if (d.kind === 'did_not_run') {
    text = DID_NOT_RUN;
    blocks.push(section(`*${DID_NOT_RUN}*`));
  } else if (d.kind === 'all_clear') {
    text = `Morning check · ${summaryLine(d)}`;
    blocks.push(section(`*Morning check* · ${escapeMrkdwn(summaryLine(d))}`));
  } else {
    const failed = failedLine(d);
    text = [failed, `Morning check · ${summaryLine(d)}`].filter(Boolean).join(' ');
    if (failed) {
      const reasons = d.failed.map((f) => escapeMrkdwn(failedReason(f))).join('\n');
      blocks.push(section(`*${escapeMrkdwn(failed)}*\n${reasons}`));
    }
    blocks.push(section(`*Morning check* · ${escapeMrkdwn(summaryLine(d))}`));
    for (const g of d.groups) {
      blocks.push(divider, section(`*${escapeMrkdwn(g.clientName)}*`));
      for (const i of g.items) blocks.push(...itemBlocks(i));
    }
    blocks.push(divider, context(footerLines(d).map(escapeMrkdwn).join('\n')));
  }

  if (d.sample) {
    blocks.push(context(SAMPLE_LABEL));
    text = `${text} (${SAMPLE_LABEL})`;
  }
  return { text, blocks };
}
