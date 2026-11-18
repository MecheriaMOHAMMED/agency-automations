// Helpers for slicing metric rows. Pure.
import { subDays } from '../domain/dates.js';
import type { Adset, DailyMetric } from '../domain/types.js';
import type { ClientData } from './types.js';

export interface Totals {
  spendCents: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

/** C-1: the last day a check on C evaluates. */
export const lastDataDay = (checkDate: string): string => subDays(checkDate, 1);

// YYYY-MM-DD strings sort the same as the dates they name, so plain string comparison is safe here.
export function rowsBetween(rows: readonly DailyMetric[], from: string, to: string): DailyMetric[] {
  return rows.filter((r) => r.date >= from && r.date <= to);
}

export function rowOn(rows: readonly DailyMetric[], date: string): DailyMetric | undefined {
  return rows.find((r) => r.date === date);
}

export function totals(rows: readonly DailyMetric[]): Totals {
  const t: Totals = { spendCents: 0, impressions: 0, clicks: 0, conversions: 0 };
  for (const r of rows) {
    t.spendCents += r.spendCents;
    t.impressions += r.impressions;
    t.clicks += r.clicks;
    t.conversions += r.conversions;
  }
  return t;
}

export const rowsFor = (data: ClientData, adsetId: string): readonly DailyMetric[] =>
  data.metrics[adsetId] ?? [];

export const activeAdsets = (data: ClientData): Adset[] =>
  data.adsets.filter((a) => a.status === 'active');

/** Rows of the `days`-day window ending C-1. */
export function windowRows(data: ClientData, adsetId: string, days: number): DailyMetric[] {
  const end = lastDataDay(data.checkDate);
  return rowsBetween(rowsFor(data, adsetId), subDays(end, days - 1), end);
}
