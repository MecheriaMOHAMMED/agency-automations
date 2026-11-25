// The small trend line shown next to each alert in the app: the metric the rule looked at, day by day,
// with the rule's limit as a dashed line, plus the alert's value and limit as short texts. Pure.
import { daysInMonth, monthStart, range, windowEnding } from '../domain/dates.js';
import { formatMoney } from '../domain/money.js';
import type { DailyMetric, RuleType } from '../domain/types.js';
import { lastDataDay } from '../rules/data.js';

export const SPARK_DAYS = 14;

export interface Spark {
  /** One value per day, oldest first. null where there is no number (no data, or no conversions for CPA). */
  points: (number | null)[];
  /** The limit for each day (a flat line, or the budget pro rata for budget pace). null when the rule has none. */
  threshold: (number | null)[] | null;
  /** What the alert found, like "$340". */
  value: string;
  /** What it was measured against, like "cap $150". */
  limit: string;
}

export interface SparkInput {
  ruleType: RuleType;
  observed: Readonly<Record<string, unknown>>;
  checkDate: string;
  currency: string;
  /** The ad set's rows, or every ad set of the client for budget pace. */
  rows: readonly DailyMetric[];
  monthlyBudgetCents?: number;
}

const num = (o: Readonly<Record<string, unknown>>, k: string): number | null => {
  const v = o[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

function byDay(rows: readonly DailyMetric[], days: readonly string[]): Map<string, DailyMetric> {
  const want = new Set(days);
  const out = new Map<string, DailyMetric>();
  for (const r of rows) {
    if (!want.has(r.date)) continue;
    const prev = out.get(r.date);
    out.set(r.date, prev ? {
      ...prev,
      spendCents: prev.spendCents + r.spendCents, impressions: prev.impressions + r.impressions,
      clicks: prev.clicks + r.clicks, conversions: prev.conversions + r.conversions,
    } : { ...r });
  }
  return out;
}

const flat = (n: number | null, len: number): (number | null)[] | null => (n === null ? null : Array.from({ length: len }, () => n));
const pct = (n: number | null): string => (n === null ? 'n/a' : `${n.toFixed(2)}%`);
const money = (n: number | null, currency: string): string => (n === null ? 'n/a' : formatMoney(n, currency));

export function buildSpark(input: SparkInput): Spark {
  const { observed: o, currency } = input;
  const end = lastDataDay(input.checkDate);

  if (input.ruleType === 'budget_pace') {
    // Month-to-date spend, day by day, against the budget spread evenly over the month.
    const days = range(monthStart(input.checkDate), end);
    const map = byDay(input.rows, days);
    const [y, m] = end.split('-').map(Number);
    const dim = daysInMonth(y!, m!);
    const budget = num(o, 'budget_cents') ?? input.monthlyBudgetCents ?? null;
    let sum = 0;
    const points = days.map((d) => (sum += map.get(d)?.spendCents ?? 0));
    const threshold = budget === null ? null : days.map((_, i) => Math.round((budget * (i + 1)) / dim));
    return { points, threshold, value: `${money(num(o, 'projected_cents'), currency)} pace`, limit: `budget ${money(budget, currency)}` };
  }

  const days = windowEnding(end, SPARK_DAYS);
  const map = byDay(input.rows, days);
  const series = (f: (r: DailyMetric) => number | null) => days.map((d) => {
    const r = map.get(d);
    return r ? f(r) : null;
  });

  switch (input.ruleType) {
    case 'daily_spend_over': {
      const cap = num(o, 'cap_cents');
      return { points: series((r) => r.spendCents), threshold: flat(cap, days.length), value: money(num(o, 'spend_cents'), currency), limit: `cap ${money(cap, currency)}` };
    }
    case 'cpa_over': {
      const limit = num(o, 'limit_cents');
      const cpa = num(o, 'cpa_cents');
      return {
        points: series((r) => (r.conversions > 0 ? Math.round(r.spendCents / r.conversions) : null)),
        threshold: flat(limit, days.length),
        value: cpa === null ? 'No conversions' : money(cpa, currency),
        limit: `limit ${money(limit, currency)}`,
      };
    }
    case 'ctr_under': {
      const floor = num(o, 'floor_pct');
      return {
        points: series((r) => (r.impressions > 0 ? (r.clicks / r.impressions) * 100 : null)),
        threshold: flat(floor, days.length),
        value: pct(num(o, 'ctr_pct')),
        limit: `floor ${pct(floor)}`,
      };
    }
    case 'no_delivery': {
      const n = num(o, 'days');
      return { points: series((r) => r.spendCents), threshold: null, value: money(0, currency), limit: n === null ? 'no spend' : `for ${n} days` };
    }
  }
}

/** The SVG path data for a sparkline box of width w and height h. Gaps (null) break the line. Pure. */
export function sparkPaths(spark: Spark, w: number, h: number, pad = 3): { line: string; threshold: string | null; last: { x: number; y: number } | null } {
  const values = [...spark.points, ...(spark.threshold ?? [])].filter((v): v is number => v !== null);
  const max = Math.max(1, ...values) * 1.1;
  const n = Math.max(spark.points.length, 2);
  const x = (i: number) => +(pad + (i * (w - pad * 2)) / (n - 1)).toFixed(1);
  const y = (v: number) => +(h - pad - (v / max) * (h - pad * 2)).toFixed(1);
  const path = (vals: readonly (number | null)[]) => {
    let d = '';
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i)} ${y(v)} `;
      pen = true;
    });
    return d.trim();
  };
  let last: { x: number; y: number } | null = null;
  for (let i = spark.points.length - 1; i >= 0; i--) {
    const v = spark.points[i];
    if (v !== null && v !== undefined) { last = { x: x(i), y: y(v) }; break; }
  }
  return { line: path(spark.points), threshold: spark.threshold ? path(spark.threshold) : null, last };
}
