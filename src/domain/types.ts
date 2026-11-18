// Domain types. No I/O here. Money is integer cents; dates are YYYY-MM-DD strings.

export type Platform = 'meta' | 'google_ads';
export type AdsetStatus = 'active' | 'paused';
export type Severity = 'high' | 'medium';
export type RuleType =
  | 'daily_spend_over'
  | 'cpa_over'
  | 'no_delivery'
  | 'ctr_under'
  | 'budget_pace';
export type AlertStatus = 'open' | 'acknowledged' | 'snoozed' | 'resolved';
export type RunStatus = 'ok' | 'partial' | 'failed' | 'running';
export type EventLevel = 'info' | 'warn' | 'error';

export const RULE_TYPES: readonly RuleType[] = [
  'daily_spend_over',
  'cpa_over',
  'no_delivery',
  'ctr_under',
  'budget_pace',
];

export interface Agency {
  id: string;
  name: string;
  timezone: string;
}

export interface Client {
  id: string;
  agencyId: string;
  name: string;
  slug: string;
  monthlyBudgetCents: number;
  owner: string;
}

export interface Adset {
  id: string;
  clientId: string;
  name: string;
  platform: Platform;
  status: AdsetStatus;
}

export interface DailyMetric {
  adsetId: string;
  date: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

export interface WatchRule {
  id: string;
  agencyId: string;
  /** null means agency default. */
  clientId: string | null;
  ruleType: RuleType;
  /** Raw params as stored (parsed JSON). Validated by each rule. */
  params: Record<string, unknown>;
  severity: Severity;
  active: boolean;
}

export type ObservedValue = number | string | null;
export type Observed = Record<string, ObservedValue>;

export interface RuleHit {
  ruleType: RuleType;
  severity: Severity;
  clientId: string;
  adsetId: string | null;
  headline: string;
  observed: Observed;
  /** Observed key compared for re-alerting; null when the rule never re-alerts for worsening. */
  worseningKey: string | null;
}

export interface Alert {
  id: string;
  clientId: string;
  adsetId: string | null;
  ruleId: string;
  ruleType: RuleType;
  severity: Severity;
  firstSeen: string;
  lastSeen: string;
  status: AlertStatus;
  /** Latest observed values. */
  observed: Observed;
  /** Observed values as of the last time the alert was shown in a digest. */
  shownObserved: Observed;
  headline: string;
  snoozedUntil: string | null;
  cleanDays: number;
}

export interface Run {
  id: string;
  checkDate: string;
  startedAt: string;
  finishedAt: string;
  status: RunStatus;
  clientsChecked: number;
  clientsFailed: number;
  /** The agency the run belongs to (the instance's agency or the sample agency). */
  agencyId?: string;
}

export interface RunEvent {
  id?: number;
  runId: string;
  level: EventLevel;
  message: string;
  detail: string | null;
}

export type RunItemKind = 'new' | 'reshown' | 'suppressed';

/** A snapshot of one alert as it stood in one run, so a digest can be re-rendered without evaluating. */
export interface RunItem {
  runId: string;
  alertId: string;
  kind: RunItemKind;
  clientId: string;
  adsetId: string | null;
  ruleType: RuleType;
  severity: Severity;
  headline: string;
  observed: Observed;
}
