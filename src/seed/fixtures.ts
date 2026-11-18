// Fictional demo agency, exactly as in docs/DEMO_DATA.md. Sample data: none of this is a real client.
import type { Adset, Agency, Client, Platform, RuleType, Severity, WatchRule } from '../domain/types.js';

export const SEED = 20261116;
export const DATA_FROM = '2026-08-18';
export const DATA_TO = '2026-11-15';
export const DEMO_CHECK_DATE = '2026-11-16';

export const AGENCY: Agency = {
  id: 'harbor-pine',
  name: 'Harbor & Pine Media',
  timezone: 'Africa/Algiers',
};

/** CPM in dollars by platform, used to derive impressions from spend. */
export const CPM_DOLLARS: Record<Platform, number> = { meta: 12, google_ads: 15 };

export type ClientFixture = Client;

export interface AdsetFixture extends Adset {
  baseSpendCents: number;
  baseConv: number;
  capCents: number;
  limitCents: number;
  /** Baseline click-through rate as a fraction (1.2% = 0.012). */
  ctr: number;
  /** First date with a metrics row. Defaults to DATA_FROM. */
  startDate?: string;
}

const client = (
  id: string, name: string, slug: string, budgetDollars: number, owner: string,
): ClientFixture => ({ id, agencyId: AGENCY.id, name, slug, monthlyBudgetCents: budgetDollars * 100, owner });

// Table order matters: it is the order the PRNG stream is consumed in.
export const CLIENTS: ClientFixture[] = [
  client('northwind', 'Northwind Outdoor', 'northwind-outdoor', 9000, 'Maya'),
  client('bright-dental', 'Bright Dental Group', 'bright-dental-group', 7000, 'Karim'),
  client('nova', 'Nova Analytics', 'nova-analytics', 14000, 'Maya'),
  client('peak-gyms', 'Peak Gyms', 'peak-gyms', 6000, 'Karim'),
  client('ledger', 'Ledger & Co', 'ledger-co', 5000, 'Maya'),
];

const adset = (
  id: string, clientId: string, name: string, platform: Platform,
  baseSpend: number, baseConv: number, cap: number, limit: number, ctrPct: number,
  extra: Partial<AdsetFixture> = {},
): AdsetFixture => ({
  id, clientId, name, platform, status: 'active',
  baseSpendCents: baseSpend * 100, baseConv, capCents: cap * 100, limitCents: limit * 100,
  ctr: ctrPct / 100,
  ...extra,
});

export const ADSETS: AdsetFixture[] = [
  adset('nw-1', 'northwind', 'Prospecting – Broad', 'meta', 140, 5, 200, 45, 1.2),
  adset('nw-2', 'northwind', 'Retargeting – 14d', 'meta', 60, 4, 90, 30, 1.6),
  adset('nw-3', 'northwind', 'Shopping – All', 'google_ads', 100, 4, 150, 40, 2.4),

  adset('bd-1', 'bright-dental', 'Implants – Broad', 'meta', 112, 2, 160, 70, 1.1),
  adset('bd-2', 'bright-dental', 'Whitening – Local', 'google_ads', 60, 3, 90, 35, 2.6),
  adset('bd-3', 'bright-dental', 'Hygiene Check-up', 'meta', 45, 2, 70, 40, 1.1),

  adset('nv-1', 'nova', 'Trial – Prospecting', 'google_ads', 180, 3, 260, 95, 2.2),
  adset('nv-2', 'nova', 'Trial – Retargeting', 'meta', 210, 6, 300, 60, 1.4),
  adset('nv-3', 'nova', 'Brand Search', 'google_ads', 40, 4, 60, 20, 3.0),

  adset('pg-1', 'peak-gyms', 'Jan Offer – LAL', 'meta', 90, 4, 130, 40, 1.3),
  adset('pg-2', 'peak-gyms', 'Free Trial – Local', 'meta', 70, 5, 100, 25, 1.5),
  adset('pg-3', 'peak-gyms', 'Brand Search', 'google_ads', 30, 3, 45, 20, 2.8),

  adset('lc-1', 'ledger', 'Lead Magnet – LAL', 'meta', 120, 3, 170, 65, 1.0),
  // T1: every row is set by the trap; baseline values here only fill the shape.
  adset('lc-2', 'ledger', 'Podcast Sponsorship Test', 'meta', 6, 0, 30, 65, 0.3, { startDate: '2026-11-09' }),
  // T2: $40/day, 1 conversion until 2026-10-15, then dark. Paused.
  adset('lc-3', 'ledger', 'Old Q2 Promo', 'meta', 40, 1, 60, 65, 1.0, { status: 'paused' }),
];

/**
 * Planted events and traps. Inside the range, any value given is exact and noise-free.
 * Values not given follow the baseline with noise, except clicks: when spend is fixed,
 * clicks use the baseline CTR without noise.
 */
export interface DayEvent {
  id: string;
  adsetId: string;
  from: string;
  to: string;
  spendCents?: number;
  conversions?: number;
  impressions?: number;
  /** Exact CTR as a fraction. */
  ctr?: number;
}

export const EVENTS: DayEvent[] = [
  { id: 'E1', adsetId: 'bd-1', from: '2026-11-11', to: '2026-11-15', spendCents: 11200, conversions: 1 },
  { id: 'E2', adsetId: 'pg-1', from: '2026-11-13', to: '2026-11-15', spendCents: 0, conversions: 0 },
  { id: 'E3', adsetId: 'nv-2', from: '2026-11-14', to: '2026-11-15', spendCents: 42000, conversions: 12 },
  { id: 'E4', adsetId: 'nw-1', from: '2026-11-09', to: '2026-11-15', spendCents: 19600, conversions: 7 },
  { id: 'E4', adsetId: 'nw-2', from: '2026-11-09', to: '2026-11-15', spendCents: 8400, conversions: 6 },
  { id: 'E4', adsetId: 'nw-3', from: '2026-11-09', to: '2026-11-15', spendCents: 14000, conversions: 6 },
  { id: 'E5', adsetId: 'bd-3', from: '2026-11-09', to: '2026-11-15', ctr: 0.0035 },
  { id: 'T1', adsetId: 'lc-2', from: '2026-11-09', to: '2026-11-15', spendCents: 600, impressions: 114, conversions: 0 },
  { id: 'T2', adsetId: 'lc-3', from: '2026-10-16', to: '2026-11-15', spendCents: 0, conversions: 0 },
];

const entityMap = (pick: (a: AdsetFixture) => number): Record<string, number> =>
  Object.fromEntries(ADSETS.map((a) => [a.id, pick(a)]));

const rule = (
  id: string, clientId: string | null, ruleType: RuleType, severity: Severity, params: Record<string, unknown>,
): WatchRule => ({ id, agencyId: AGENCY.id, clientId, ruleType, params, severity, active: true });

export const RULES: WatchRule[] = [
  rule('default-daily-spend-over', null, 'daily_spend_over', 'high', {
    cap_cents: 10000,
    tolerance_pct: 5,
    entity_caps_cents: entityMap((a) => a.capCents),
  }),
  rule('default-cpa-over', null, 'cpa_over', 'high', {
    limit_cents: 5000,
    window_days: 5,
    min_spend_cents: 20000,
    entity_limits_cents: entityMap((a) => a.limitCents),
  }),
  rule('default-no-delivery', null, 'no_delivery', 'medium', { days: 3 }),
  rule('default-ctr-under', null, 'ctr_under', 'medium', { floor_pct: 0.6, window_days: 7, min_impressions: 2000 }),
  rule('default-budget-pace', null, 'budget_pace', 'medium', { tolerance_pct: 10 }),
  // Override path: Nova replaces the default no_delivery rule entirely.
  rule('nova-no-delivery', 'nova', 'no_delivery', 'medium', { days: 2 }),
];
