// The facts object (docs/specs/01, "Facts object"): every number a report may contain, computed in
// code. Pure. Percent change is null when the previous value is 0; ratios come from totals; top
// movers need a minimum volume.
import { diffDays, range, subDays } from '../domain/dates.js';

export interface Period {
  start: string;
  end: string;
}

export interface Change {
  current: number | null;
  previous: number | null;
  /** null when there's no previous value to compare with ("new this period"). */
  change_pct: number | null;
}

export interface SourceFacts {
  source: string;
  spend: Change;
  conversions: Change;
  cpa: Change;
}

export interface Mover {
  entity: string;
  source: string;
  metric: 'conversions';
  current: number;
  previous: number;
  change_pct: number;
}

export interface Facts {
  client: string;
  currency: string;
  period: Period;
  previous: Period;
  totals: {
    spend: Change;
    conversions: Change;
    cpa: Change;
    clicks: Change;
    impressions: Change;
    ctr: Change;
    sessions?: Change;
    conversion_rate?: Change;
  };
  by_source: SourceFacts[];
  top_movers: Mover[];
  flags: string[];
  kpis: string[];
  /** Sources that returned no data this period; the report says so. */
  missing_sources: string[];
}

export interface FactRow {
  source: string;
  entityId: string;
  entityName: string;
  date: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

export interface FactsInput {
  client: string;
  currency: string;
  period: Period;
  previous: Period;
  rows: readonly FactRow[];
  /** GA4 sessions per day, when a property is connected. */
  sessions?: readonly { date: string; sessions: number }[];
  kpis: readonly string[];
  /** Sources the client is expected to have (so a silent one is reported, not hidden). */
  expectedSources: readonly string[];
}

/** Volume a mover needs in at least one period, so 1 → 3 conversions isn't a headline. */
export const MIN_MOVER_CONVERSIONS = 10;
export const MIN_MOVER_CHANGE_PCT = 20;
const FLAG_THRESHOLD_PCT = 10;

const round = (x: number, d: number): number => Math.round(x * 10 ** d) / 10 ** d;

export function change(current: number | null, previous: number | null, decimals = 2): Change {
  const c = current === null ? null : round(current, decimals);
  const p = previous === null ? null : round(previous, decimals);
  const pct = c === null || p === null || p === 0 ? null : round(((c - p) / Math.abs(p)) * 100, 1);
  return { current: c, previous: p, change_pct: pct };
}

const inPeriod = (date: string, p: Period) => date >= p.start && date <= p.end;

interface Sums { spendCents: number; impressions: number; clicks: number; conversions: number }
const empty = (): Sums => ({ spendCents: 0, impressions: 0, clicks: 0, conversions: 0 });
function sum(rows: readonly FactRow[]): Sums {
  const s = empty();
  for (const r of rows) {
    s.spendCents += r.spendCents;
    s.impressions += r.impressions;
    s.clicks += r.clicks;
    s.conversions += r.conversions;
  }
  return s;
}

const money = (cents: number) => cents / 100;
const cpa = (s: Sums): number | null => (s.conversions > 0 ? s.spendCents / 100 / s.conversions : null);
const ctr = (s: Sums): number | null => (s.impressions > 0 ? (s.clicks / s.impressions) * 100 : null);

/** The previous period of the same length, ending the day before `p` starts. */
export function previousPeriod(p: Period): Period {
  const days = diffDays(p.start, p.end) + 1;
  const end = subDays(p.start, 1);
  return { start: subDays(end, days - 1), end };
}

export function buildFacts(input: FactsInput): Facts {
  const cur = input.rows.filter((r) => inPeriod(r.date, input.period));
  const prev = input.rows.filter((r) => inPeriod(r.date, input.previous));
  const c = sum(cur);
  const p = sum(prev);

  const totals: Facts['totals'] = {
    spend: change(money(c.spendCents), money(p.spendCents)),
    conversions: change(c.conversions, p.conversions, 0),
    cpa: change(cpa(c), cpa(p)),
    clicks: change(c.clicks, p.clicks, 0),
    impressions: change(c.impressions, p.impressions, 0),
    ctr: change(ctr(c), ctr(p)),
  };

  if (input.sessions && input.sessions.length > 0) {
    const sCur = input.sessions.filter((s) => inPeriod(s.date, input.period)).reduce((a, s) => a + s.sessions, 0);
    const sPrev = input.sessions.filter((s) => inPeriod(s.date, input.previous)).reduce((a, s) => a + s.sessions, 0);
    totals.sessions = change(sCur, sPrev, 0);
    totals.conversion_rate = change(sCur > 0 ? (c.conversions / sCur) * 100 : null, sPrev > 0 ? (p.conversions / sPrev) * 100 : null);
  }

  const sources = [...new Set(input.rows.map((r) => r.source))].sort();
  const by_source: SourceFacts[] = sources.map((source) => {
    const sc = sum(cur.filter((r) => r.source === source));
    const sp = sum(prev.filter((r) => r.source === source));
    return {
      source,
      spend: change(money(sc.spendCents), money(sp.spendCents)),
      conversions: change(sc.conversions, sp.conversions, 0),
      cpa: change(cpa(sc), cpa(sp)),
    };
  });

  const entities = new Map<string, { name: string; source: string; cur: number; prev: number }>();
  for (const r of [...cur, ...prev]) {
    const e = entities.get(r.entityId) ?? { name: r.entityName, source: r.source, cur: 0, prev: 0 };
    if (inPeriod(r.date, input.period)) e.cur += r.conversions;
    else e.prev += r.conversions;
    entities.set(r.entityId, e);
  }
  const top_movers: Mover[] = [...entities.values()]
    .filter((e) => e.prev > 0 && Math.max(e.cur, e.prev) >= MIN_MOVER_CONVERSIONS)
    .map((e) => ({ entity: e.name, source: e.source, metric: 'conversions' as const, current: e.cur, previous: e.prev, change_pct: round(((e.cur - e.prev) / e.prev) * 100, 1) }))
    .filter((m) => Math.abs(m.change_pct) >= MIN_MOVER_CHANGE_PCT)
    .sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct) || a.entity.localeCompare(b.entity))
    .slice(0, 3);

  const flags: string[] = [];
  const flag = (ch: Change, up: string, down: string) => {
    if (ch.change_pct === null) return;
    if (ch.change_pct >= FLAG_THRESHOLD_PCT) flags.push(up);
    if (ch.change_pct <= -FLAG_THRESHOLD_PCT) flags.push(down);
  };
  flag(totals.spend, 'spend_up', 'spend_down');
  flag(totals.conversions, 'conversions_up', 'conversions_down');
  flag(totals.cpa, 'cpa_worsened', 'cpa_improved');
  if (p.spendCents === 0 && p.conversions === 0 && p.impressions === 0) flags.push('no_previous_data');

  const periodDates = new Set(range(input.period.start, input.period.end));
  const present = new Set(cur.filter((r) => periodDates.has(r.date)).map((r) => r.source));
  const missing_sources = input.expectedSources.filter((s) => !present.has(s));

  return {
    client: input.client, currency: input.currency, period: input.period, previous: input.previous,
    totals, by_source, top_movers, flags, kpis: [...input.kpis], missing_sources,
  };
}
