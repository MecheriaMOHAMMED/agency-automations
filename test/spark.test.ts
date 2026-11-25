import { describe, expect, it } from 'vitest';
import { buildSpark, sparkPaths, SPARK_DAYS } from '../src/digest/spark.js';
import { range, subDays } from '../src/domain/dates.js';
import type { DailyMetric } from '../src/domain/types.js';

const CHECK = '2026-11-25';
const END = '2026-11-24';

function rows(days: number, f: (i: number, date: string) => Partial<DailyMetric>, adsetId = 'a'): DailyMetric[] {
  return range(subDays(END, days - 1), END).map((date, i) => ({
    adsetId, date, spendCents: 10_000, impressions: 5_000, clicks: 100, conversions: 4, ...f(i, date),
  }));
}

describe('sparklines', () => {
  it('overspend: 14 days of daily spend ending the day before the check, the cap as a flat line', () => {
    const s = buildSpark({
      ruleType: 'daily_spend_over', checkDate: CHECK, currency: 'USD',
      observed: { spend_cents: 34_000, cap_cents: 15_000 },
      rows: rows(20, (i) => ({ spendCents: i === 19 ? 34_000 : 11_000 })),
    });
    expect(s.points).toHaveLength(SPARK_DAYS);
    expect(s.points.at(-1)).toBe(34_000);
    expect(s.points[0]).toBe(11_000);
    expect(new Set(s.threshold)).toEqual(new Set([15_000]));
    expect([s.value, s.limit]).toEqual(['$340', 'cap $150']);
  });

  it('missing days and days without conversions are gaps, not zeros', () => {
    const r = rows(14, (i) => ({ conversions: i === 5 ? 0 : 2 })).filter((x) => x.date !== '2026-11-20');
    const s = buildSpark({ ruleType: 'cpa_over', checkDate: CHECK, currency: 'USD', observed: { cpa_cents: 5_520, limit_cents: 5_000 }, rows: r });
    expect(s.points[5]).toBeNull();
    expect(s.points[9]).toBeNull();
    expect(s.points[0]).toBe(5_000);
    expect([s.value, s.limit]).toEqual(['$55', 'limit $50']);
    expect(buildSpark({ ruleType: 'cpa_over', checkDate: CHECK, currency: 'USD', observed: { cpa_cents: null, limit_cents: 5_000 }, rows: r }).value).toBe('No conversions');
  });

  it('low CTR in percent with the floor; no delivery has no limit line', () => {
    const ctr = buildSpark({ ruleType: 'ctr_under', checkDate: CHECK, currency: 'USD', observed: { ctr_pct: 0.42, floor_pct: 0.6 }, rows: rows(14, () => ({ clicks: 21 })) });
    expect(ctr.points[0]).toBeCloseTo(0.42);
    expect([ctr.value, ctr.limit]).toEqual(['0.42%', 'floor 0.60%']);
    const nd = buildSpark({ ruleType: 'no_delivery', checkDate: CHECK, currency: 'USD', observed: { days: 3 }, rows: rows(14, (i) => (i >= 11 ? { spendCents: 0, impressions: 0 } : {})) });
    expect(nd.threshold).toBeNull();
    expect(nd.points.slice(-3)).toEqual([0, 0, 0]);
    expect([nd.value, nd.limit]).toEqual(['$0', 'for 3 days']);
  });

  it('budget pace: month-to-date spend of every ad set against the budget spread over the month', () => {
    const r = [...rows(30, () => ({ spendCents: 6_000 }), 'a'), ...rows(30, () => ({ spendCents: 4_000 }), 'b')];
    const s = buildSpark({ ruleType: 'budget_pace', checkDate: CHECK, currency: 'USD', observed: { projected_cents: 360_300, budget_cents: 300_000 }, rows: r });
    expect(s.points).toHaveLength(24);
    expect(s.points[0]).toBe(10_000);
    expect(s.points.at(-1)).toBe(240_000);
    expect(s.threshold![0]).toBe(10_000);
    expect(s.threshold!.at(-1)).toBe(240_000);
    expect([s.value, s.limit]).toEqual(['$3,603 pace', 'budget $3,000']);
  });

  it('draws paths that break at gaps and ends on the last known point', () => {
    const p = sparkPaths({ points: [1, 2, null, 4], threshold: [3, 3, 3, 3], value: '', limit: '' }, 100, 30);
    expect(p.line.match(/M/g)).toHaveLength(2);
    expect(p.threshold).toMatch(/^M3 /);
    expect(p.last!.x).toBe(97);
  });
});
