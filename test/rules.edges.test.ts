// Phase 3 gate 4: edge cases for each rule.
import { describe, expect, it } from 'vitest';
import type { DailyMetric, RuleHit } from '../src/domain/types.js';
import { formatDollars } from '../src/domain/money.js';
import { budgetPace } from '../src/rules/budget-pace.js';
import { cpaOver } from '../src/rules/cpa-over.js';
import { ctrUnder } from '../src/rules/ctr-under.js';
import { dailySpendOver } from '../src/rules/daily-spend-over.js';
import { noDelivery } from '../src/rules/no-delivery.js';
import type { ClientData, RunnableRule } from '../src/rules/types.js';
import { clientData, days, testAdset } from './helpers.js';

const C = '2026-11-16';

function hits(rule: RunnableRule, params: Record<string, unknown>, data: ClientData): RuleHit[] {
  const out = rule.run(params, data, 'medium');
  if (!out.ok) throw new Error(out.reason);
  return out.hits;
}

const withDay = (rows: DailyMetric[], date: string, v: Partial<DailyMetric>): DailyMetric[] =>
  rows.map((r) => (r.date === date ? { ...r, ...v } : r));

describe('formatDollars', () => {
  it('rounds to whole dollars with separators', () => {
    expect(formatDollars(42000)).toBe('$420');
    expect(formatDollars(1164000)).toBe('$11,640');
    expect(formatDollars(11249)).toBe('$112');
    expect(formatDollars(0)).toBe('$0');
    expect(formatDollars(123456789)).toBe('$1,234,568');
  });
});

describe('daily_spend_over', () => {
  const params = { cap_cents: 10000, tolerance_pct: 5 };
  const run = (spend: number, extra: Record<string, unknown> = {}, status: 'active' | 'paused' = 'active') =>
    hits(dailySpendOver, { ...params, ...extra }, clientData(C, days('a1', '2026-11-15', '2026-11-15', { spendCents: spend }), {
      adsets: [testAdset({ status })],
    }));

  it('exactly at cap × (1 + tolerance) does not fire', () => {
    expect(run(10500)).toEqual([]);
  });

  it('one cent over fires, with the cap in the headline', () => {
    const [h] = run(10501);
    expect(h).toMatchObject({
      adsetId: 'a1', headline: 'Spent $105 yesterday (cap $100)',
      observed: { spend_cents: 10501, cap_cents: 10000 }, worseningKey: 'spend_cents',
    });
  });

  it('uses the entity cap over the fallback', () => {
    expect(run(15000, { entity_caps_cents: { a1: 20000 } })).toEqual([]);
    expect(run(21001, { entity_caps_cents: { a1: 20000 } })).toHaveLength(1);
  });

  it('paused ad sets never fire', () => {
    expect(run(99999, {}, 'paused')).toEqual([]);
  });

  it('only looks at C-1: no row yesterday means no fire, and later rows are ignored', () => {
    const rows = days('a1', '2026-11-16', '2026-11-17', { spendCents: 99999 });
    expect(hits(dailySpendOver, params, clientData(C, rows))).toEqual([]);
  });
});

describe('cpa_over', () => {
  const params = { limit_cents: 5000, window_days: 5, min_spend_cents: 20000 };
  const window = (v: { spendCents: number; conversions: number }) => days('a1', '2026-11-11', '2026-11-15', v);
  const run = (rows: DailyMetric[], extra: Record<string, unknown> = {}) =>
    hits(cpaOver, { ...params, ...extra }, clientData(C, rows));

  it('CPA exactly at the limit does not fire', () => {
    expect(run(window({ spendCents: 5000, conversions: 1 }))).toEqual([]);
  });

  it('just over the limit fires', () => {
    const rows = withDay(window({ spendCents: 5000, conversions: 1 }), '2026-11-15', { spendCents: 5005 });
    const [h] = run(rows);
    expect(h).toMatchObject({
      headline: 'CPA $50 over 5 days (limit $50, spend $250)',
      observed: { spend_cents: 25005, conversions: 5, cpa_cents: 5001, limit_cents: 5000 },
      worseningKey: 'cpa_cents',
    });
  });

  it('zero conversions fires with its own wording, null CPA and spend as the worsening key', () => {
    const [h] = run(window({ spendCents: 4800, conversions: 0 }), { limit_cents: 7000 });
    expect(h).toMatchObject({
      headline: 'No conversions in 5 days (spend $240, limit $70)',
      observed: { spend_cents: 24000, conversions: 0, cpa_cents: null, limit_cents: 7000 },
      worseningKey: 'spend_cents',
    });
  });

  it('spend just below the min_spend guard is not evaluated', () => {
    const rows = withDay(window({ spendCents: 4000, conversions: 0 }), '2026-11-15', { spendCents: 3999 });
    expect(run(rows)).toEqual([]);
  });

  it('spend exactly at the guard is evaluated', () => {
    expect(run(window({ spendCents: 4000, conversions: 0 }))).toHaveLength(1);
  });

  it('only counts the window: older bad days do not count', () => {
    const rows = [
      ...days('a1', '2026-11-01', '2026-11-10', { spendCents: 50000, conversions: 0 }),
      ...window({ spendCents: 5000, conversions: 2 }),
    ];
    expect(run(rows)).toEqual([]);
  });

  it('uses the entity limit and ignores paused ad sets', () => {
    const rows = window({ spendCents: 6000, conversions: 1 });
    expect(run(rows, { entity_limits_cents: { a1: 6000 } })).toEqual([]);
    expect(run(rows)).toHaveLength(1);
    expect(
      hits(cpaOver, params, clientData(C, rows, { adsets: [testAdset({ status: 'paused' })] })),
    ).toEqual([]);
  });
});

describe('no_delivery', () => {
  const zero = { spendCents: 0, impressions: 0, clicks: 0, conversions: 0 };
  const run = (rows: DailyMetric[], status: 'active' | 'paused' = 'active', d = 3) =>
    hits(noDelivery, { days: d }, clientData(C, rows, { adsets: [testAdset({ status })] }));

  it('fires after N full days of zero spend and zero impressions', () => {
    const rows = [...days('a1', '2026-11-01', '2026-11-12'), ...days('a1', '2026-11-13', '2026-11-15', zero)];
    const [h] = run(rows);
    expect(h).toMatchObject({ headline: 'Active, no spend for 3 days', observed: { days: 3 }, worseningKey: null });
  });

  it('does not fire after only N-1 zero days', () => {
    const rows = [...days('a1', '2026-11-01', '2026-11-13'), ...days('a1', '2026-11-14', '2026-11-15', zero)];
    expect(run(rows)).toEqual([]);
  });

  it('a missing day row means the rule is not evaluated', () => {
    const rows = days('a1', '2026-11-13', '2026-11-15', zero).filter((r) => r.date !== '2026-11-14');
    expect(run(rows)).toEqual([]);
  });

  it('a brand-new ad set with fewer than N rows is not evaluated', () => {
    expect(run(days('a1', '2026-11-14', '2026-11-15', zero))).toEqual([]);
  });

  it('zero spend with impressions does not count as no delivery', () => {
    const rows = withDay(days('a1', '2026-11-13', '2026-11-15', zero), '2026-11-14', { impressions: 5 });
    expect(run(rows)).toEqual([]);
  });

  it('paused ad sets never fire', () => {
    expect(run(days('a1', '2026-10-01', '2026-11-15', zero), 'paused')).toEqual([]);
  });

  it('respects the days param', () => {
    const rows = [...days('a1', '2026-11-01', '2026-11-13'), ...days('a1', '2026-11-14', '2026-11-15', zero)];
    expect(run(rows, 'active', 2)).toHaveLength(1);
  });
});

describe('ctr_under', () => {
  const params = { floor_pct: 0.6, window_days: 7, min_impressions: 2000 };
  const week = (clicks: number) => days('a1', '2026-11-09', '2026-11-15', { impressions: 1000, clicks });
  const run = (rows: DailyMetric[]) => hits(ctrUnder, params, clientData(C, rows));

  it('CTR exactly at the floor does not fire', () => {
    expect(run(week(6))).toEqual([]); // 42 / 7000 = 0.60%
  });

  it('just under the floor fires, computed from totals', () => {
    const rows = withDay(week(6), '2026-11-15', { clicks: 5 }); // 41 / 7000 = 0.5857%
    const [h] = run(rows);
    expect(h).toMatchObject({
      headline: 'CTR 0.59% over 7 days (floor 0.60%)',
      observed: { ctr_pct: 0.59, floor_pct: 0.6, impressions: 7000 },
      worseningKey: 'ctr_pct',
    });
  });

  it('impressions just below the guard are not evaluated; exactly at the guard are', () => {
    const below = days('a1', '2026-11-15', '2026-11-15', { impressions: 1999, clicks: 0 });
    const at = days('a1', '2026-11-15', '2026-11-15', { impressions: 2000, clicks: 0 });
    expect(run(below)).toEqual([]);
    expect(run(at)).toHaveLength(1);
  });

  it('ignores paused ad sets', () => {
    expect(hits(ctrUnder, params, clientData(C, week(0), { adsets: [testAdset({ status: 'paused' })] }))).toEqual([]);
  });
});

describe('budget_pace', () => {
  const params = { tolerance_pct: 10 };
  // Budget $3,000, tolerance 10% => fires above $3,300. On 11-16: MTD = 15 days, avg7 = daily, remaining 15.
  const run = (checkDate: string, rows: DailyMetric[], adsets = [testAdset()]) =>
    hits(budgetPace, params, clientData(checkDate, rows, { adsets, client: { monthlyBudgetCents: 300000 } }));

  it('projection exactly at budget × (1 + tolerance) does not fire', () => {
    expect(run(C, days('a1', '2026-10-01', '2026-11-15', { spendCents: 11000 }))).toEqual([]); // 30 × $110 = $3,300
  });

  it('just over fires with MTD, projection and over_pct', () => {
    const [h] = run(C, days('a1', '2026-10-01', '2026-11-15', { spendCents: 11001 }));
    expect(h).toMatchObject({
      adsetId: null,
      headline: 'On pace for $3,300 against a $3,000 budget (+10%)',
      observed: { mtd_cents: 165015, projected_cents: 330030, budget_cents: 300000, over_pct: 10 },
      worseningKey: 'projected_cents',
    });
  });

  it('is skipped on the first day of the month, however high the spend', () => {
    expect(run('2026-12-01', days('a1', '2026-11-01', '2026-11-30', { spendCents: 99999 }))).toEqual([]);
  });

  it('on the second day uses one day of MTD and a 7-day average reaching into the previous month', () => {
    // MTD = 12-01 only ($200). avg7 over 11-25..12-01 = $200. Remaining 12-02..12-31 = 30 days.
    const [h] = run('2026-12-02', days('a1', '2026-11-01', '2026-12-01', { spendCents: 20000 }));
    expect(h?.observed).toMatchObject({ mtd_cents: 20000, projected_cents: 620000 });
  });

  it('counts paused ad sets in client spend and sums across ad sets', () => {
    const adsets = [testAdset(), testAdset({ id: 'a2', status: 'paused' })];
    const rows = [
      ...days('a1', '2026-10-01', '2026-11-15', { spendCents: 6000 }),
      ...days('a2', '2026-10-01', '2026-11-15', { spendCents: 6000 }),
    ];
    expect(run(C, rows, adsets)).toHaveLength(1); // 30 × $120 = $3,600
    expect(run(C, rows.filter((r) => r.adsetId === 'a1'), adsets)).toEqual([]);
  });

  it('ignores rows on or after the check date', () => {
    const rows = [
      ...days('a1', '2026-10-01', '2026-11-15', { spendCents: 5000 }),
      ...days('a1', '2026-11-16', '2026-11-30', { spendCents: 999999 }),
    ];
    expect(run(C, rows)).toEqual([]);
  });
});
