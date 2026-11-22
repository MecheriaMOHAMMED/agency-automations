// Turning facts into words: the AI prompt (the AI sees only the facts), the numbers-only draft used
// when there's no AI or it fails, and the one-line KPI summary for Slack and email. Pure.
import { daysInMonth } from '../domain/dates.js';
import { formatMoney } from '../domain/money.js';
import type { Change, Facts } from './facts.js';

export type Tone = 'plain' | 'friendly' | 'formal';

const TONE_TEXT: Record<Tone, string> = {
  plain: 'Plain and direct.',
  friendly: 'Warm and friendly, still precise.',
  formal: 'Formal and concise.',
};

export function buildPrompt(facts: Facts, tone: Tone): { system: string; user: string } {
  return {
    system: [
      'You write a short performance summary that an ad agency sends to its client.',
      'Rules:',
      '- Use only numbers that appear in the facts JSON. Never calculate, estimate or invent a number.',
      '- Write money with the currency in the facts, percentages with one decimal as given.',
      '- When change_pct is null, say "new this period", never a percentage.',
      '- No invented causes. If the data does not show a reason, say what will be checked.',
      '- Plain language, no marketing filler, no exclamation marks, under 180 words.',
      '- Three short sections with these exact headings: "What changed", "Why it likely changed", "What happens next".',
      `- Tone: ${TONE_TEXT[tone]}`,
      '- Order the metrics by the client\'s KPI list.',
    ].join('\n'),
    user: `Facts:\n${JSON.stringify(facts, null, 2)}`,
  };
}

const pct = (c: Change): string => {
  if (c.change_pct === null) return 'new this period';
  const sign = c.change_pct > 0 ? '+' : c.change_pct < 0 ? '−' : '';
  return `${sign}${Math.abs(c.change_pct).toFixed(1)}%`;
};

function metric(facts: Facts, key: string): { label: string; value: string; change: Change } | null {
  const t = facts.totals as Record<string, Change | undefined>;
  const c = t[key];
  if (!c || c.current === null) return null;
  const cur = c.current;
  switch (key) {
    case 'spend': return { label: 'Spend', value: formatMoney(Math.round(cur * 100), facts.currency), change: c };
    case 'cpa': return { label: 'CPA', value: `${formatMoney(Math.round(cur * 100), facts.currency)}`, change: c };
    case 'conversions': return { label: 'Conversions', value: String(cur), change: c };
    case 'clicks': return { label: 'Clicks', value: String(cur), change: c };
    case 'impressions': return { label: 'Impressions', value: String(cur), change: c };
    case 'ctr': return { label: 'CTR', value: `${cur.toFixed(2)}%`, change: c };
    case 'sessions': return { label: 'Sessions', value: String(cur), change: c };
    case 'conversion_rate': return { label: 'Conversion rate', value: `${cur.toFixed(2)}%`, change: c };
    default: return null;
  }
}

/** "Spend $4,211 (+5.8%) · Conversions 96 (+35.2%) · CPA $44 (−21.8%)" in KPI order. */
export function kpiLine(facts: Facts): string {
  const keys = [...facts.kpis, 'spend', 'conversions', 'cpa'].filter((k, i, a) => a.indexOf(k) === i);
  return keys
    .map((k) => metric(facts, k))
    .filter((m): m is NonNullable<typeof m> => m !== null)
    .slice(0, 4)
    .map((m) => `${m.label} ${m.value} (${pct(m.change)})`)
    .join(' · ');
}

/** The draft used without AI: every figure comes straight from the facts. */
export function numbersOnlyDraft(facts: Facts): string {
  const lines = ['What changed'];
  const keys = [...facts.kpis, 'spend', 'conversions', 'cpa', 'ctr', 'sessions'].filter((k, i, a) => a.indexOf(k) === i);
  for (const k of keys) {
    const m = metric(facts, k);
    if (m) lines.push(`${m.label}: ${m.value} (${m.change.change_pct === null ? 'new this period' : `${pct(m.change)} on the previous period`}).`);
  }
  for (const mv of facts.top_movers) {
    lines.push(`${mv.entity}: ${mv.current} conversions, against ${mv.previous} in the previous period (${mv.change_pct > 0 ? '+' : '−'}${Math.abs(mv.change_pct).toFixed(1)}%).`);
  }
  if (facts.missing_sources.length > 0) lines.push(`No data this period from: ${facts.missing_sources.map(sourceLabel).join(', ')}.`);
  lines.push('', 'What happens next', 'We will keep watching these numbers and report again next period.');
  return lines.join('\n');
}

export const sourceLabel = (s: string): string =>
  ({ meta_ads: 'Meta Ads', google_ads: 'Google Ads', csv: 'CSV upload', ga4: 'Google Analytics' } as Record<string, string>)[s] ?? s;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 9–15", "Oct 27 – Nov 2", or "October 2026" for a whole month. */
export function periodLabel(start: string, end: string): string {
  const [sy, sm, sd] = start.split('-').map(Number) as [number, number, number];
  const [ey, em, ed] = end.split('-').map(Number) as [number, number, number];
  const lastDay = daysInMonth(ey, em);
  if (sd === 1 && sm === em && sy === ey && ed === lastDay) {
    const long = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${long[sm - 1]} ${sy}`;
  }
  if (sm === em && sy === ey) return `${MONTHS[sm - 1]} ${sd}–${ed}`;
  return `${MONTHS[sm - 1]} ${sd} – ${MONTHS[em - 1]} ${ed}`;
}
