// Phase 9 gate 1, 2 and 6: spec 02 tests 1–8 through the real pipeline (Meta sync → check → digest)
// on fixtures built from the demo dataset; failure honesty with Meta failing; sample check speed.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderText } from '../src/digest/text.js';
import { DID_NOT_RUN } from '../src/digest/model.js';
import { conversionsOf, syncMetaAccount } from '../src/connectors/meta.js';
import { formatMoney } from '../src/domain/money.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { saveClientRule } from '../src/watcher/rules-config.js';
import { runWatcher } from '../src/watcher/run.js';
import { loadSample } from '../src/web/sample.js';
import { closeStore, emptyStore } from './runner-helpers.js';
import {
  META_TOKEN, T0, accountOf, deps, extraDays, liveClientId, metaFetch, metaFixture, setupLiveAgency,
} from './live-helpers.js';

const EXPECTED = [
  ['Bright Dental Group', 'Implants – Broad', 'CPA $112 over 5 days (limit $70, spend $560)'],
  ['Bright Dental Group', 'Hygiene Check-up', 'CTR 0.35% over 7 days (floor 0.60%)'],
  ['Nova Analytics', 'Trial – Retargeting', 'Spent $420 yesterday (cap $300)'],
  ['Northwind Outdoor', 'Monthly budget', 'On pace for $11,639 against a $9,000 budget (+29%)'],
  ['Peak Gyms', 'Jan Offer – LAL', 'Active, no spend for 3 days'],
];

const shown = (digest: Awaited<ReturnType<typeof runWatcher>>['digest']) =>
  digest.kind === 'report' ? digest.groups.flatMap((g) => g.items.map((i) => [g.clientName, i.subject, i.headline])) : [];

let store: PostgresStore;
beforeEach(async () => {
  store = await emptyStore();
});
afterEach(() => closeStore(store));

describe('Meta sync', () => {
  it('converts money to cents, counts one conversion type, and fills zero rows from the creation day', async () => {
    const fx = metaFixture();
    const synced = await syncMetaAccount(
      { token: META_TOKEN, accountId: accountOf('peak-gyms'), clientId: 'meta:act_4', from: '2026-11-01', to: '2026-11-15', conversionAction: null },
      metaFetch(fx),
    );
    expect(synced.entities.map((e) => [e.id, e.status])).toEqual([['meta:pg-1', 'active'], ['meta:pg-2', 'active'], ['meta:pg-3', 'active']]);
    const pg1 = synced.rows.filter((r) => r.entityId === 'meta:pg-1').sort((a, b) => a.date.localeCompare(b.date));
    expect(pg1).toHaveLength(15);
    expect(pg1.slice(-3).map((r) => r.spendCents)).toEqual([0, 0, 0]); // filled: Meta sent nothing for these days
    expect(pg1[0]!.conversions).toBe(4);
    expect(synced.actionTypes).toEqual(['link_click', 'purchase']);
  });

  it('does not fill days before an ad set existed', async () => {
    const synced = await syncMetaAccount(
      { token: META_TOKEN, accountId: accountOf('ledger'), clientId: 'meta:act_5', from: '2026-11-01', to: '2026-11-15', conversionAction: null },
      metaFetch(metaFixture()),
    );
    const lc2 = synced.rows.filter((r) => r.entityId === 'meta:lc-2');
    expect(lc2.map((r) => r.date).sort()[0]).toBe('2026-11-09');
  });

  it('counts the first default conversion type only, or the one the client chose', () => {
    const actions = [{ action_type: 'purchase', value: '3' }, { action_type: 'omni_purchase', value: '3' }, { action_type: 'lead', value: '9' }];
    expect(conversionsOf(actions, null)).toBe(3);
    expect(conversionsOf(actions, 'lead')).toBe(9);
    expect(conversionsOf(actions, 'complete_registration')).toBe(0);
  });
});

describe('spec 02 tests 1–8 on Meta fixtures', () => {
  it('1–3: the seeded events give exactly the five alerts, on the right ad sets, and nothing else', async () => {
    const vault = await setupLiveAgency(store.db);
    const fx = metaFixture();
    const out = await runWatcher(deps(store.db, vault, metaFetch(fx)), { checkDate: '2026-11-16' });
    expect(shown(out.digest).sort()).toEqual([...EXPECTED].sort());
    const text = renderText(out.digest);
    expect(text.startsWith('Morning check · 5 accounts · 5 alerts across 4 accounts\n')).toBe(true);
    expect(text).toContain('1 account clear.');
    expect(text).not.toContain('Sample data');
    expect(out.result.run).toMatchObject({ status: 'ok', clientsChecked: 5, agencyId: 'main' });
    expect(fx.calls.some((u) => u.includes('after='))).toBe(true); // paging was exercised
  });

  it('4: three checks on the same data show each alert once', async () => {
    const vault = await setupLiveAgency(store.db);
    const fx = metaFixture();
    const d = deps(store.db, vault, metaFetch(fx));
    const counts = [];
    for (let i = 0; i < 3; i++) counts.push(shown((await runWatcher(d, { checkDate: '2026-11-16' })).digest).length);
    expect(counts).toEqual([5, 0, 0]);
  });

  it('5: an alert whose number gets 25% worse is shown again', async () => {
    const vault = await setupLiveAgency(store.db);
    const fx = metaFixture();
    await runWatcher(deps(store.db, vault, metaFetch(fx)), { checkDate: '2026-11-16' });
    const nv2 = fx.rows.find((r) => r.adsetId === 'nv-2' && r.date === '2026-11-15')!;
    nv2.spendCents = 52500;
    const again = await runWatcher(deps(store.db, vault, metaFetch(fx)), { checkDate: '2026-11-16' });
    expect(shown(again.digest)).toEqual([['Nova Analytics', 'Trial – Retargeting', 'Spent $525 yesterday (cap $300)']]);
  });

  it('6: an alert resolves after two clean days', async () => {
    const vault = await setupLiveAgency(store.db);
    const fx = metaFixture(extraDays('2026-11-16', '2026-11-18'));
    const d = deps(store.db, vault, metaFetch(fx));
    await runWatcher(d, { checkDate: '2026-11-16' });
    const id = (await store.listLiveAlerts()).find((a) => a.adsetId === 'meta:nv-2')!.id;
    await runWatcher(d, { checkDate: '2026-11-17' });
    expect((await store.getAlert(id))?.status).toBe('open');
    await runWatcher(d, { checkDate: '2026-11-18' });
    expect((await store.getAlert(id))?.status).toBe('resolved');
  });

  it('7: Meta failing for one account names it first and never says all clear; failing for all says the check did not run', async () => {
    const vault = await setupLiveAgency(store.db);
    const fx = metaFixture();
    fx.failAccount = { [accountOf('peak-gyms')]: 190 };
    const one = await runWatcher(deps(store.db, vault, metaFetch(fx)), { checkDate: '2026-11-16' });
    const text = renderText(one.digest);
    expect(text.startsWith('Could not check: Peak Gyms.\n')).toBe(true);
    expect(text).toContain("Peak Gyms: Meta didn't accept this token.");
    expect(text).not.toContain('all clear');
    expect(shown(one.digest)).toHaveLength(4);
    expect((await store.db.query<{ status: string }>(`SELECT status FROM connections WHERE id = 'meta_ads'`))[0]!.status).toBe('failing');

    fx.failAccount = Object.fromEntries(['northwind', 'bright-dental', 'nova', 'peak-gyms', 'ledger'].map((c) => [accountOf(c), 190]));
    const all = await runWatcher(deps(store.db, vault, metaFetch(fx)), { checkDate: '2026-11-17' });
    expect(renderText(all.digest)).toBe(`${DID_NOT_RUN}\n`);
  });

  it('7b: a watched Meta client without a token is a failure, not a clean account', async () => {
    const vault = await setupLiveAgency(store.db);
    await vault.delete('meta_ads.token');
    const out = await runWatcher(deps(store.db, vault, metaFetch(metaFixture())), { checkDate: '2026-11-16' });
    expect(renderText(out.digest)).toBe(`${DID_NOT_RUN}\n`);
  });

  it('8: a client rule replaces the agency rule', async () => {
    const vault = await setupLiveAgency(store.db);
    await saveClientRule(store.db, liveClientId('bright-dental'), 'cpa_over', {
      params: { limit_cents: 15000, window_days: 5, min_spend_cents: 20000 }, active: true,
    });
    const out = await runWatcher(deps(store.db, vault, metaFetch(metaFixture())), { checkDate: '2026-11-16' });
    expect(shown(out.digest).map((s) => s[2])).not.toContain('CPA $112 over 5 days (limit $70, spend $560)');
    expect(shown(out.digest)).toHaveLength(4);
  });

  it('unwatched clients are not checked and not counted', async () => {
    const vault = await setupLiveAgency(store.db);
    await store.db.query(`UPDATE clients SET watched = FALSE WHERE id = $1`, [liveClientId('peak-gyms')]);
    const out = await runWatcher(deps(store.db, vault, metaFetch(metaFixture())), { checkDate: '2026-11-16' });
    expect(renderText(out.digest).startsWith('Morning check · 4 accounts · 4 alerts across 3 accounts')).toBe(true);
  });

  it('headlines use the agency currency', async () => {
    const vault = await setupLiveAgency(store.db, { currency: 'EUR' });
    const out = await runWatcher(deps(store.db, vault, metaFetch(metaFixture())), { checkDate: '2026-11-16' });
    expect(shown(out.digest).map((s) => s[2])).toContain('Spent €420 yesterday (cap €300)');
    expect(formatMoney(1164000, 'GBP')).toBe('£11,640');
    expect(formatMoney(5000, 'MAD')).toBe('50 MAD');
  });
});

describe('Slack digest post', () => {
  it('posts the digest with the contact line to the chosen channel; a Slack failure is recorded, not thrown', async () => {
    const vault = await setupLiveAgency(store.db);
    await vault.set('slack.bot_token', 'xoxb-1-2-fixture');
    await store.db.query(
      `INSERT INTO connections (id, kind, status, details) VALUES ('slack', 'slack', 'ok', $1::jsonb)`,
      [JSON.stringify({ channelId: 'C1', channelName: 'morning-digest' })],
    );
    const fx = metaFixture();
    const posts: { blocks: { type: string; elements?: { text: string }[] }[]; channel: string }[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      if (url.includes('slack.com/api/chat.postMessage')) {
        posts.push(JSON.parse(String(init!.body)));
        return new Response(JSON.stringify(posts.length === 1 ? { ok: true } : { ok: false, error: 'channel_not_found' }), { status: 200 });
      }
      return metaFetch(fx)(url, init);
    };
    const first = await runWatcher(deps(store.db, vault, fetch), { checkDate: '2026-11-16' });
    expect(first.slack).toMatchObject({ ok: true });
    expect(posts[0]!.channel).toBe('C1');
    const last = posts[0]!.blocks[posts[0]!.blocks.length - 1]!;
    expect(last.elements?.[0]?.text).toBe('Built by TheDarkHorse · mohammed@thedarkhorse.dev');

    await store.db.query(`UPDATE agency SET contact_line_enabled = FALSE`);
    const second = await runWatcher(deps(store.db, vault, fetch), { checkDate: '2026-11-17' });
    expect(second.slack).toMatchObject({ ok: false, code: 'slack_channel_missing' });
    expect(JSON.stringify(posts[1]!.blocks)).not.toContain('mohammed@thedarkhorse.dev');
    expect((await store.listRunEvents(second.result.run.id)).map((e) => e.message)).toContain(
      "Could not post to Slack: The channel #morning-digest can't be found.",
    );
  });
});

describe('speed', () => {
  it('a full check of the sample agency runs in under 60 seconds', async () => {
    const start = performance.now();
    const result = await loadSample(store, () => T0);
    const ms = performance.now() - start;
    expect(result.run.clientsChecked).toBe(5);
    expect(ms).toBeLessThan(60_000);
  });
});
