import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { daysRemainingInMonth, monthStart, range, subDays, windowEnding } from '../src/domain/dates.js';
import type { DailyMetric } from '../src/domain/types.js';
import { ADSETS, CLIENTS, DATA_FROM, DATA_TO, DEMO_CHECK_DATE, RULES } from '../src/seed/fixtures.js';
import { findEvent, generateMetrics, impressionsFor, mulberry32, seedDemo } from '../src/seed/generate.js';
import { pgliteDb } from '../src/store/db.js';
import { migrate } from '../src/store/migrate.js';
import { createPostgresStore, type PostgresStore } from '../src/store/postgres.js';
import { closeStore, emptyStore, seededStore } from './runner-helpers.js';

// Content tables and a deterministic order for each. `seq` columns are insertion counters, not content.
const TABLES: [string, string][] = [
  ['agency', 'id'],
  ['clients', 'id'],
  ['entities', 'id'],
  ['metrics_daily', 'entity_id, date'],
  ['watch_rules', 'id'],
];

async function contentHash(store: PostgresStore): Promise<string> {
  const h = createHash('sha256');
  for (const [t, order] of TABLES) {
    const rows = await store.db.query<Record<string, unknown>>(`SELECT * FROM ${t} ORDER BY ${order}`);
    h.update(t);
    h.update(JSON.stringify(rows.map(({ seq: _seq, ...rest }) => rest)));
  }
  return h.digest('hex');
}

const rows = generateMetrics();
const byKey = new Map(rows.map((r) => [`${r.adsetId}|${r.date}`, r]));
const row = (adsetId: string, date: string): DailyMetric => {
  const r = byKey.get(`${adsetId}|${date}`);
  if (!r) throw new Error(`no row ${adsetId} ${date}`);
  return r;
};
const fixture = (id: string) => ADSETS.find((a) => a.id === id)!;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('mulberry32', () => {
  it('is deterministic and in [0, 1)', () => {
    const a = mulberry32(20261116);
    const b = mulberry32(20261116);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('differs by seed', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('gate 1: determinism', () => {
  it('two seeds into separate stores produce identical content', async () => {
    const s1 = await emptyStore();
    const s2 = await emptyStore();
    await seedDemo(s1);
    await seedDemo(s2);
    expect(await contentHash(s1)).toBe(await contentHash(s2));
    await closeStore(s1);
    await closeStore(s2);
  });

  it('seeding the same store twice changes nothing (idempotent)', async () => {
    const s = await seededStore();
    const before = await contentHash(s);
    await seedDemo(s);
    expect(await contentHash(s)).toBe(before);
    await closeStore(s);
  });

  it('reseeding replaces only the sample agency and leaves real data alone', async () => {
    const s = await seededStore();
    await s.insertAgency({ id: 'real', name: 'Real Agency', timezone: 'UTC' });
    await s.insertClient({ id: 'real-1', agencyId: 'real', name: 'Real Client', slug: 'real-client', monthlyBudgetCents: 100, owner: '' });
    await seedDemo(s);
    expect((await s.listClients()).map((c) => c.id)).toContain('real-1');
    expect((await s.listAgencies()).map((a) => a.id).sort()).toEqual(['harbor-pine', 'real']);
    await closeStore(s);
  });

  describe('on disk', () => {
    let dir: string;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'adcheck-seed-'));
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('reopening and reseeding a file database keeps the same hash', async () => {
      const a = await pgliteDb({ dataDir: join(dir, 'pg') });
      await migrate(a);
      const sa = createPostgresStore(a);
      await seedDemo(sa);
      const first = await contentHash(sa);
      await a.close();
      const b = await pgliteDb({ dataDir: join(dir, 'pg') });
      expect(await migrate(b)).toEqual([]);
      const sb = createPostgresStore(b);
      await seedDemo(sb);
      expect(await contentHash(sb)).toBe(first);
      await b.close();
    });
  });
});

describe('gate 2: row coverage', () => {
  const days = range(DATA_FROM, DATA_TO);

  it('covers 90 days', () => {
    expect(days).toHaveLength(90);
  });

  it('has 5 clients, 15 ad sets, 6 rules, and a row per ad set per day except lc-2', async () => {
    const s = await seededStore();
    expect(await s.listClients()).toHaveLength(5);
    let adsets = 0;
    for (const c of CLIENTS) adsets += (await s.listAdsets(c.id)).length;
    expect(adsets).toBe(15);
    expect(await s.listRules('harbor-pine')).toHaveLength(6);
    for (const a of ADSETS) {
      const got = (await s.getMetrics(a.id, DATA_FROM, DATA_TO)).map((m) => m.date);
      expect(got, a.id).toEqual(a.id === 'lc-2' ? range('2026-11-09', DATA_TO) : days);
    }
    expect(rows).toHaveLength(14 * 90 + 7);
    await closeStore(s);
  });

  it('lc-3 is paused and every other ad set is active', async () => {
    const s = await seededStore();
    for (const c of CLIENTS) {
      for (const a of await s.listAdsets(c.id)) expect(a.status, a.id).toBe(a.id === 'lc-3' ? 'paused' : 'active');
    }
    await closeStore(s);
  });

  it('seeds the Nova no_delivery override with days 2', () => {
    const o = RULES.filter((r) => r.clientId !== null);
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ clientId: 'nova', ruleType: 'no_delivery', params: { days: 2 } });
  });

  it('seeds entity caps and limits from the fixture table', () => {
    const spend = RULES.find((r) => r.ruleType === 'daily_spend_over')!;
    const cpa = RULES.find((r) => r.ruleType === 'cpa_over')!;
    expect((spend.params.entity_caps_cents as Record<string, number>)['nv-2']).toBe(30000);
    expect((cpa.params.entity_limits_cents as Record<string, number>)['bd-1']).toBe(7000);
    expect(Object.keys(spend.params.entity_caps_cents as object)).toHaveLength(15);
  });
});

describe('gate 3: planted events match DEMO_DATA exactly', () => {
  it('E1 bd-1: $112 and 1 conversion on 11-11..11-15; window CPA $112', () => {
    const w = windowEnding('2026-11-15', 5).map((d) => row('bd-1', d));
    for (const r of w) expect(r).toMatchObject({ spendCents: 11200, conversions: 1 });
    expect(sum(w.map((r) => r.spendCents))).toBe(56000);
    expect(sum(w.map((r) => r.conversions))).toBe(5);
    expect(row('bd-1', '2026-11-10').conversions).toBe(2);
  });

  it('E2 pg-1: all zero 11-13..11-15, normal on 11-12', () => {
    for (const d of range('2026-11-13', '2026-11-15')) {
      expect(row('pg-1', d)).toMatchObject({ spendCents: 0, impressions: 0, clicks: 0, conversions: 0 });
    }
    const normal = row('pg-1', '2026-11-12');
    expect(normal.spendCents).toBeGreaterThan(8000);
    expect(normal.conversions).toBe(4);
  });

  it('E3 nv-2: $420 and 12 conversions on 11-14 and 11-15; 5-day CPA under $60', () => {
    for (const d of ['2026-11-14', '2026-11-15']) {
      expect(row('nv-2', d)).toMatchObject({ spendCents: 42000, conversions: 12, impressions: 35000 });
    }
    expect(row('nv-2', '2026-11-13').spendCents).toBeLessThan(30000);
    const w = windowEnding('2026-11-15', 5).map((d) => row('nv-2', d));
    expect(sum(w.map((r) => r.spendCents)) / sum(w.map((r) => r.conversions))).toBeLessThan(6000);
  });

  it('E4 northwind: exactly 1.4x baseline 11-09..11-15 with 7, 6, 6 conversions, under caps', () => {
    const expected = { 'nw-1': [19600, 7], 'nw-2': [8400, 6], 'nw-3': [14000, 6] } as const;
    for (const [id, [spend, conv]] of Object.entries(expected)) {
      for (const d of range('2026-11-09', '2026-11-15')) {
        expect(row(id, d), `${id} ${d}`).toMatchObject({ spendCents: spend, conversions: conv });
        expect(spend).toBeLessThanOrEqual(fixture(id).capCents * 1.05);
      }
    }
  });

  it('E4 northwind budget pace on 11-16 falls in the stated ranges', () => {
    const C = DEMO_CHECK_DATE;
    const ids = ['nw-1', 'nw-2', 'nw-3'];
    const spendOn = (d: string) => sum(ids.map((id) => row(id, d).spendCents));
    const mtd = sum(range(monthStart(C), subDays(C, 1)).map(spendOn));
    const avg7 = sum(windowEnding(subDays(C, 1), 7).map(spendOn)) / 7;
    const projected = mtd + avg7 * daysRemainingInMonth(C);
    const overPct = (projected / 900000 - 1) * 100;
    expect(avg7).toBe(42000);
    expect(mtd).toBeGreaterThan(520000);
    expect(mtd).toBeLessThan(548000);
    expect(projected).toBeGreaterThan(1100000);
    expect(projected).toBeLessThan(1230000);
    expect(overPct).toBeGreaterThan(22);
    expect(overPct).toBeLessThan(36);
  });

  it('E5 bd-3: CTR exactly 0.35% on 11-09..11-15, spend and conversions on baseline', () => {
    const w = range('2026-11-09', '2026-11-15').map((d) => row('bd-3', d));
    for (const r of w) {
      expect(r.clicks).toBe(Math.round(r.impressions * 0.0035));
      expect(r.impressions).toBe(impressionsFor(r.spendCents, 'meta'));
      expect(r.spendCents).toBeGreaterThanOrEqual(4500 * 0.92);
      expect(r.spendCents).toBeLessThanOrEqual(4500 * 1.08);
      expect(r.conversions).toBe(2);
    }
    expect(sum(w.map((r) => r.impressions))).toBeGreaterThan(2000);
  });

  it('T1 lc-2: $6, 114 impressions, 0 conversions, under both volume guards', () => {
    const w = range('2026-11-09', '2026-11-15').map((d) => row('lc-2', d));
    for (const r of w) {
      expect(r).toMatchObject({ spendCents: 600, impressions: 114, conversions: 0 });
      expect(r.clicks).toBe(Math.round(114 * 0.003));
    }
    expect(sum(w.slice(-5).map((r) => r.spendCents))).toBe(3000);
    expect(sum(w.map((r) => r.impressions))).toBe(798);
  });

  it('T2 lc-3: baseline with 1 conversion until 10-15, then dark to 11-15', () => {
    expect(row('lc-3', '2026-10-15').conversions).toBe(1);
    expect(row('lc-3', '2026-10-15').spendCents).toBeGreaterThan(3600);
    for (const d of range('2026-10-16', '2026-11-15')) {
      expect(row('lc-3', d)).toMatchObject({ spendCents: 0, impressions: 0, clicks: 0, conversions: 0 });
    }
  });

  it('T5 nw-1 spends $196 on 11-15, under the $210 threshold', () => {
    expect(row('nw-1', '2026-11-15').spendCents).toBe(19600);
    expect(19600).toBeLessThanOrEqual(20000 * 1.05);
  });
});

describe('gate 4: baseline behaviour on non-event days', () => {
  it('conversions equal base_conv on every non-event day', () => {
    let checked = 0;
    for (const r of rows) {
      if (findEvent(r.adsetId, r.date)) continue;
      expect(r.conversions, `${r.adsetId} ${r.date}`).toBe(fixture(r.adsetId).baseConv);
      checked++;
    }
    // 1267 rows minus 76 event/trap days (E1 5, E2 3, E3 2, E4 21, E5 7, T1 7, T2 31).
    expect(checked).toBe(1191);
  });

  it('spend stays within ±8% of baseline and impressions follow the CPM', () => {
    for (const r of rows) {
      if (findEvent(r.adsetId, r.date)) continue;
      const a = fixture(r.adsetId);
      expect(r.spendCents).toBeGreaterThanOrEqual(Math.floor(a.baseSpendCents * 0.92));
      expect(r.spendCents).toBeLessThanOrEqual(Math.ceil(a.baseSpendCents * 1.08));
      expect(r.impressions).toBe(impressionsFor(r.spendCents, a.platform));
      const ctr = r.clicks / r.impressions;
      expect(ctr).toBeGreaterThan(a.ctr * 0.9);
      expect(ctr).toBeLessThan(a.ctr * 1.1);
    }
  });

  it('noise actually varies spend from day to day', () => {
    const spends = new Set(range('2026-09-01', '2026-09-30').map((d) => row('nw-1', d).spendCents));
    expect(spends.size).toBeGreaterThan(20);
  });
});
