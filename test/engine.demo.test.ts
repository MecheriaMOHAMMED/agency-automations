// Phase 3 gate 1, 2, 3, 5: the engine against the demo agency.
import { describe, expect, it } from 'vitest';
import { range } from '../src/domain/dates.js';
import { evaluateClient, resolveRules, type EngineHit } from '../src/rules/index.js';
import { CLIENTS, DEMO_CHECK_DATE, RULES as DEMO_RULES } from '../src/seed/fixtures.js';
import { demoClientData } from './helpers.js';

const runAll = (checkDate: string) => {
  const results = demoClientData(checkDate).map((d) => evaluateClient(d, DEMO_RULES));
  return {
    hits: results.flatMap((r) => r.hits),
    skipped: results.flatMap((r) => r.skipped),
  };
};

const summary = (h: EngineHit) => [h.clientId, h.ruleType, h.adsetId, h.severity];

describe('gate 1: the five expected hits on 2026-11-16', () => {
  const { hits, skipped } = runAll(DEMO_CHECK_DATE);

  it('produces exactly five hits and skips nothing', () => {
    expect(skipped).toEqual([]);
    expect(hits.map(summary).sort()).toEqual(
      [
        ['bright-dental', 'cpa_over', 'bd-1', 'high'],
        ['bright-dental', 'ctr_under', 'bd-3', 'medium'],
        ['nova', 'daily_spend_over', 'nv-2', 'high'],
        ['northwind', 'budget_pace', null, 'medium'],
        ['peak-gyms', 'no_delivery', 'pg-1', 'medium'],
      ].sort(),
    );
  });

  const hit = (ruleType: string) => hits.find((h) => h.ruleType === ruleType)!;

  it('E1 cpa_over bd-1', () => {
    const h = hit('cpa_over');
    expect(h.headline).toBe('CPA $112 over 5 days (limit $70, spend $560)');
    expect(h.observed).toEqual({ spend_cents: 56000, conversions: 5, cpa_cents: 11200, limit_cents: 7000 });
    expect(h.worseningKey).toBe('cpa_cents');
    expect(h.ruleId).toBe('default-cpa-over');
  });

  it('E2 no_delivery pg-1', () => {
    const h = hit('no_delivery');
    expect(h.headline).toBe('Active, no spend for 3 days');
    expect(h.observed).toEqual({ days: 3 });
    expect(h.worseningKey).toBeNull();
  });

  it('E3 daily_spend_over nv-2', () => {
    const h = hit('daily_spend_over');
    expect(h.headline).toBe('Spent $420 yesterday (cap $300)');
    expect(h.observed).toEqual({ spend_cents: 42000, cap_cents: 30000 });
    expect(h.worseningKey).toBe('spend_cents');
  });

  it('E4 budget_pace northwind, numbers within the stated ranges', () => {
    const h = hit('budget_pace');
    expect(h.adsetId).toBeNull();
    expect(h.headline).toMatch(/^On pace for \$11,\d{3} against a \$9,000 budget \(\+\d+%\)$/);
    const projected = h.observed.projected_cents as number;
    const overPct = h.observed.over_pct as number;
    expect(projected).toBeGreaterThanOrEqual(1100000);
    expect(projected).toBeLessThanOrEqual(1230000);
    expect(overPct).toBeGreaterThanOrEqual(22);
    expect(overPct).toBeLessThanOrEqual(36);
    expect(h.observed.budget_cents).toBe(900000);
    const mtd = h.observed.mtd_cents as number;
    expect(mtd).toBeGreaterThan(520000);
    expect(mtd).toBeLessThan(548000);
    // projected = MTD + avg7 ($420) × 15 remaining days
    expect(projected).toBe(mtd + 42000 * 15);
    expect(h.headline).toContain(`(+${overPct}%)`);
  });

  it('E5 ctr_under bd-3', () => {
    const h = hit('ctr_under');
    expect(h.headline).toBe('CTR 0.35% over 7 days (floor 0.60%)');
    expect(h.observed.ctr_pct).toBe(0.35);
    expect(h.observed.floor_pct).toBe(0.6);
    expect(h.observed.impressions as number).toBeGreaterThan(2000);
  });

  it('CPA does not fire for nv-2 (E3) or bd-3 (E5)', () => {
    expect(hits.filter((h) => h.ruleType === 'cpa_over' && h.adsetId !== 'bd-1')).toEqual([]);
  });
});

describe('gate 2: traps T1, T2, T4, T5 produce no hits', () => {
  const { hits } = runAll(DEMO_CHECK_DATE);

  it('T1 lc-2 (volume guards) and T2 lc-3 (paused) never fire', () => {
    expect(hits.filter((h) => h.adsetId === 'lc-2' || h.adsetId === 'lc-3')).toEqual([]);
  });

  it('T4 Ledger & Co is clean', () => {
    expect(hits.filter((h) => h.clientId === 'ledger')).toEqual([]);
  });

  it('T5 nw-1 near-miss on daily spend does not fire', () => {
    expect(hits.filter((h) => h.adsetId === 'nw-1')).toEqual([]);
  });

  it('T2 lc-3 would fire no_delivery if it were active (proves the paused check matters)', () => {
    const data = demoClientData(DEMO_CHECK_DATE).find((d) => d.client.id === 'ledger')!;
    const activeLc3 = { ...data, adsets: data.adsets.map((a) => ({ ...a, status: 'active' as const })) };
    const hit = evaluateClient(activeLc3, DEMO_RULES).hits.filter((h) => h.adsetId === 'lc-3');
    expect(hit.map((h) => h.ruleType)).toEqual(['no_delivery']);
  });
});

describe('gate 3 (T3): no hits on any date from 2026-09-01 to 2026-11-10', () => {
  const dates = range('2026-09-01', '2026-11-10');

  it('covers 71 dates', () => {
    expect(dates).toHaveLength(71);
  });

  it('every client is clean on every date', () => {
    const noisy = dates.flatMap((d) => runAll(d).hits.map((h) => `${d} ${h.clientId} ${h.ruleType} ${h.adsetId}`));
    expect(noisy).toEqual([]);
  });
});

describe('gate 5: the Nova override', () => {
  it('Nova gets its own no_delivery rule; every other client gets the default', () => {
    for (const c of CLIENTS) {
      const nd = resolveRules(DEMO_RULES, c.id).filter((r) => r.ruleType === 'no_delivery');
      expect(nd).toHaveLength(1);
      expect(nd[0]!.id, c.id).toBe(c.id === 'nova' ? 'nova-no-delivery' : 'default-no-delivery');
    }
  });

  it('every client gets exactly one rule of each of the five types', () => {
    for (const c of CLIENTS) {
      expect(resolveRules(DEMO_RULES, c.id).map((r) => r.ruleType)).toEqual([
        'daily_spend_over', 'cpa_over', 'no_delivery', 'ctr_under', 'budget_pace',
      ]);
    }
  });

  it('the override replaces params entirely (no merge)', () => {
    const nova = resolveRules(DEMO_RULES, 'nova').find((r) => r.ruleType === 'no_delivery')!;
    expect(nova.params).toEqual({ days: 2 });
  });
});
