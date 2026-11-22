// The number check (docs/specs/01, "Validation step"): every number in a summary must exist in the
// facts, allowing normal rounding. Pure. A report with an unverified figure is never sent.
import { diffDays } from '../domain/dates.js';
import type { Facts } from './facts.js';

export interface Validation {
  ok: boolean;
  /** Figures as written in the text that match nothing in the facts. */
  unverified: string[];
}

// A number as people write it: optional sign (including the unicode minus), optional currency,
// thousands separators, decimals, optional percent.
const NUMBER = /(?:[+\-−]\s?)?(?:[$€£₹]|CA\$|A\$|NZ\$)?\s?\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|(?:[+\-−]\s?)?(?:[$€£₹]|CA\$|A\$|NZ\$)?\s?\d+(?:\.\d+)?%?/g;

interface Found {
  raw: string;
  value: number;
  decimals: number;
}

export function extractNumbers(text: string): Found[] {
  const out: Found[] = [];
  for (const m of text.matchAll(NUMBER)) {
    // A number glued to a word ("14d", "Q2", "nw-3") is part of a name, not a figure.
    const start = m.index + (m[0].length - m[0].trimStart().length);
    const before = text[start - 1] ?? ' ';
    const after = text[m.index + m[0].length] ?? ' ';
    if (/[\p{L}\d_]/u.test(before) || /[\p{L}_]/u.test(after)) continue;
    const raw = m[0].trim();
    const digits = raw.replace(/[+\-−\s$€£₹%A-Z,]/g, '');
    if (digits === '' || digits === '.') continue;
    const decimals = digits.includes('.') ? digits.split('.')[1]!.length : 0;
    out.push({ raw, value: Number(digits), decimals });
  }
  return out;
}

/** Every number the facts allow: values, their absolute values, and the parts of the period dates. */
export function allowedNumbers(facts: Facts): number[] {
  const out: number[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'number' && Number.isFinite(v)) out.push(Math.abs(v));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(facts.totals);
  walk(facts.by_source);
  walk(facts.top_movers);
  for (const d of [facts.period.start, facts.period.end, facts.previous.start, facts.previous.end]) {
    const [y, m, day] = d.split('-').map(Number);
    out.push(y!, m!, day!);
  }
  // The period length ("over 7 days").
  out.push(diffDays(facts.period.start, facts.period.end) + 1);
  return out;
}

/** A figure matches when it equals a fact rounded or truncated to the precision it was written with. */
export function matches(found: Found, value: number): boolean {
  const scale = 10 ** found.decimals;
  const rounded = Math.round(value * scale) / scale;
  const truncated = Math.trunc(value * scale) / scale;
  return Math.abs(rounded - found.value) < 1e-9 || Math.abs(truncated - found.value) < 1e-9;
}

/** Removes the client and ad set names the facts mention, so numbers inside names aren't checked as figures. */
function withoutNames(text: string, facts: Facts): string {
  const names = [facts.client, ...facts.top_movers.map((m) => m.entity)].filter((n) => n.length > 0).sort((a, b) => b.length - a.length);
  let out = text;
  for (const n of names) out = out.split(n).join(' ');
  return out;
}

export function validateSummary(text: string, facts: Facts): Validation {
  const allowed = allowedNumbers(facts);
  const unverified = extractNumbers(withoutNames(text, facts))
    .filter((f) => !allowed.some((v) => matches(f, v)))
    .map((f) => f.raw);
  return { ok: unverified.length === 0, unverified: [...new Set(unverified)] };
}
