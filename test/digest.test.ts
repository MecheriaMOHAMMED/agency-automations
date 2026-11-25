// Phase 5 gate 1-3: snapshots, the all-clear honesty rule, "Sample data" everywhere. Plus HTML brand checks and --post.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderHtml } from '../src/digest/html.js';
import { digestForRun } from '../src/digest/load.js';
import type { Digest } from '../src/digest/model.js';
import { postToSlack } from '../src/digest/post.js';
import { escapeMrkdwn, renderSlack } from '../src/digest/slack.js';
import { renderText } from '../src/digest/text.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { check, closeStore, failingSource, seededStore, type Checked } from './runner-helpers.js';

type Case = 'demo' | 'all_clear' | 'some_failed' | 'all_failed';

let store: PostgresStore;
const digests = {} as Record<Case, Digest>;

beforeAll(async () => {
  store = await seededStore();
  const digestOf = async (c: Promise<Checked>) => digestForRun(store, (await c).result.run, true);
  digests.demo = await digestOf(check(store, '2026-11-16'));
  await store.clearHistory();
  digests.all_clear = await digestOf(check(store, '2026-10-10'));
  await store.clearHistory();
  digests.some_failed = await digestOf(check(store, '2026-11-16', failingSource(store, ['peak-gyms'])));
  await store.clearHistory();
  digests.all_failed = await digestOf(check(store, '2026-11-16', failingSource(store, 'all')));
});
afterAll(() => closeStore(store));

const CASES: Case[] = ['demo', 'all_clear', 'some_failed', 'all_failed'];

describe('gate 1: snapshots', () => {
  it('cases have the expected kinds', () => {
    expect(CASES.map((c) => digests[c].kind)).toEqual(['report', 'all_clear', 'report', 'did_not_run']);
  });

  for (const c of CASES) {
    it(`text: ${c}`, () => {
      expect(renderText(digests[c])).toMatchSnapshot();
    });
    it(`slack: ${c}`, () => {
      expect(renderSlack(digests[c])).toMatchSnapshot();
    });
  }

  it('the demo text digest is exactly as expected', () => {
    expect(renderText(digests.demo)).toBe(`Morning check · 5 accounts · 5 alerts across 4 accounts

Bright Dental Group
  [254f] CPA over limit · Implants – Broad
         CPA $112 over 5 days (limit $70, spend $560)
  [ec2a] Low CTR · Hygiene Check-up
         CTR 0.35% over 7 days (floor 0.60%)

Nova Analytics
  [b450] Overspend · Trial – Retargeting
         Spent $420 yesterday (cap $300)

Northwind Outdoor
  [f2ca] Budget pace · Monthly budget
         On pace for $11,639 against a $9,000 budget (+29%)

Peak Gyms
  [4492] No delivery · Jan Offer – LAL
         Active, no spend for 3 days

1 account clear.

Sample data
`);
  });
});

describe('gate 2: all clear never appears when any client failed', () => {
  const renderAll = (d: Digest) => [renderText(d), JSON.stringify(renderSlack(d)), renderHtml(d)];

  it('appears in every format for the genuine all-clear case', () => {
    for (const out of renderAll(digests.all_clear)) expect(out).toContain('all clear');
  });

  it('never appears for some-failed or all-failed, in any format', () => {
    for (const c of ['some_failed', 'all_failed'] as const) {
      for (const out of renderAll(digests[c])) expect(out.toLowerCase()).not.toContain('all clear');
    }
  });

  it('a failure on an otherwise clean date is still not all clear', async () => {
    await store.clearHistory();
    const c = await check(store, '2026-10-10', failingSource(store, ['ledger']));
    const d = await digestForRun(store, c.result.run, true);
    expect(d.kind).toBe('report');
    for (const out of renderAll(d)) expect(out.toLowerCase()).not.toContain('all clear');
    expect(renderText(d).startsWith('Could not check: Ledger & Co.')).toBe(true);
  });
});

describe('gate 3: every rendering of demo data says Sample data', () => {
  for (const c of CASES) {
    it(c, () => {
      expect(renderText(digests[c])).toContain('Sample data');
      expect(JSON.stringify(renderSlack(digests[c]))).toContain('Sample data');
      expect(renderSlack(digests[c]).text).toContain('Sample data');
      expect(renderHtml(digests[c])).toContain('Sample data');
    });
  }

  it('non-sample digests carry no label', () => {
    const real = { ...digests.demo, sample: false };
    expect(renderText(real)).not.toContain('Sample data');
    expect(renderHtml(real)).not.toContain('Sample data');
  });
});

describe('slack details', () => {
  it('has a divider between clients and the four button action ids per alert', () => {
    const msg = renderSlack(digests.demo);
    expect(msg.blocks.filter((b) => b.type === 'divider')).toHaveLength(5); // 4 clients + footer
    const actions = msg.blocks.filter((b) => b.type === 'actions') as { elements: { action_id: string }[] }[];
    expect(actions).toHaveLength(5);
    expect(actions[0]!.elements.map((e) => e.action_id)).toEqual(['ack:254f', 'snooze1:254f', 'snooze3:254f', 'snooze7:254f']);
  });

  it('escapes mrkdwn control characters', () => {
    expect(escapeMrkdwn('Ledger & Co <x>')).toBe('Ledger &amp; Co &lt;x&gt;');
    expect(JSON.stringify(renderSlack(digests.all_failed))).not.toContain('<');
  });
});

describe('html details', () => {
  const html = () => renderHtml(digests.demo);

  it('is self-contained: no external scripts, stylesheets, fonts or images', () => {
    expect(html()).not.toMatch(/<script|<link|@import|url\(|<img|https?:\/\//);
  });

  it('uses the brand palette and no purple', () => {
    // docs/DESIGN.md tokens, light and dark: paper and ink with the cobalt accent.
    const TOKENS = ['#ECECE8', '#F6F6F3', '#C8C8C1', '#111111', '#5C5C56', '#2448D8', '#0E0E0C', '#171714', '#2F2F2B', '#EDEDE6', '#9C9C94', '#7B9BFF'];
    for (const c of TOKENS) expect(html()).toContain(c);
    const hexes = html().match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    expect(new Set(hexes.map((h) => h.toUpperCase()))).toEqual(new Set(TOKENS));
    expect(html()).not.toMatch(/gradient|purple|violet|box-shadow|text-shadow/i);
  });

  it('puts category labels and figures in amber spans, escapes names', () => {
    expect(html()).toContain('<span class="label">CPA over limit</span>');
    expect(html()).toContain('<span class="fig">$112</span>');
    expect(html()).toContain('<span class="fig">0.35%</span>');
    expect(html()).toContain('<span class="fig">+29%</span>');
    expect(html()).toContain('Bright Dental Group');
    const failed = renderHtml(digests.some_failed);
    expect(failed).toContain('Could not check: Peak Gyms.');
  });

  it('has a viewport meta and no emoji or exclamation marks in visible copy', () => {
    expect(html()).toContain('name="viewport"');
    const visible = html().replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, '');
    expect(visible).not.toMatch(/!|\p{Extended_Pictographic}/u);
  });
});

describe('optional Slack post', () => {
  const msg = () => renderSlack(digests.demo);

  it('sends nothing and does not fail without SLACK_WEBHOOK_URL', async () => {
    let called = false;
    const r = await postToSlack(msg(), {}, async () => {
      called = true;
      return { ok: true, status: 200 };
    });
    expect(r).toEqual({ sent: false, reason: 'SLACK_WEBHOOK_URL is not set; nothing was sent.' });
    expect(called).toBe(false);
  });

  it('posts the JSON when the variable is set', async () => {
    const calls: { url: string; body: string }[] = [];
    const r = await postToSlack(msg(), { SLACK_WEBHOOK_URL: 'https://hooks.slack.test/x' }, async (url, init) => {
      calls.push({ url, body: init.body });
      return { ok: true, status: 200 };
    });
    expect(r).toEqual({ sent: true, status: 200 });
    expect(JSON.parse(calls[0]!.body)).toEqual(msg());
  });

  it('reports a network failure without throwing or echoing the URL', async () => {
    const r = await postToSlack(msg(), { SLACK_WEBHOOK_URL: 'https://hooks.slack.test/secret' }, async () => {
      throw new Error('boom https://hooks.slack.test/secret');
    });
    expect(r.sent).toBe(false);
    expect(JSON.stringify(r)).not.toContain('secret');
  });
});
