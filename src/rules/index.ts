// Rule engine: resolves the effective rule set for a client and runs it. Pure.
import { RULE_TYPES, type RuleHit, type RuleType, type WatchRule } from '../domain/types.js';
import { budgetPace } from './budget-pace.js';
import { cpaOver } from './cpa-over.js';
import { ctrUnder } from './ctr-under.js';
import { dailySpendOver } from './daily-spend-over.js';
import { noDelivery } from './no-delivery.js';
import type { ClientData, RunnableRule } from './types.js';

export type { ClientData } from './types.js';

export const RULES: Readonly<Record<RuleType, RunnableRule>> = {
  daily_spend_over: dailySpendOver,
  cpa_over: cpaOver,
  no_delivery: noDelivery,
  ctr_under: ctrUnder,
  budget_pace: budgetPace,
};

const isRuleType = (t: string): t is RuleType => (RULE_TYPES as readonly string[]).includes(t);

/** A hit together with the stored rule that produced it. */
export interface EngineHit extends RuleHit {
  ruleId: string;
}

export interface SkippedRule {
  ruleId: string;
  ruleType: string;
  clientId: string;
  reason: string;
}

export interface ClientEvaluation {
  /** The rules that were applied, one per rule type at most, in RULE_TYPES order. */
  applied: WatchRule[];
  hits: EngineHit[];
  skipped: SkippedRule[];
}

/**
 * Effective rules for one client: active rules only; for each rule type, the client's own rule
 * replaces the agency default entirely. Unknown rule types are returned so the engine can skip
 * and report them.
 */
export function resolveRules(rules: readonly WatchRule[], clientId: string): WatchRule[] {
  const live = rules.filter((r) => r.active && (r.clientId === null || r.clientId === clientId));
  const types = [...new Set(live.map((r) => r.ruleType as string))];
  const order = (t: string) => (isRuleType(t) ? RULE_TYPES.indexOf(t) : RULE_TYPES.length);
  types.sort((a, b) => order(a) - order(b));

  return types.map((type) => {
    const ofType = live.filter((r) => r.ruleType === type);
    return ofType.find((r) => r.clientId === clientId) ?? ofType[0]!;
  });
}

export function evaluateClient(data: ClientData, rules: readonly WatchRule[]): ClientEvaluation {
  const applied = resolveRules(rules, data.client.id);
  const hits: EngineHit[] = [];
  const skipped: SkippedRule[] = [];

  for (const rule of applied) {
    const base = { ruleId: rule.id, ruleType: rule.ruleType as string, clientId: data.client.id };
    if (!isRuleType(rule.ruleType)) {
      skipped.push({ ...base, reason: `unknown rule type "${rule.ruleType as string}"` });
      continue;
    }
    const outcome = RULES[rule.ruleType].run(rule.params, data, rule.severity);
    if (!outcome.ok) {
      skipped.push({ ...base, reason: outcome.reason });
      continue;
    }
    for (const hit of outcome.hits) hits.push({ ...hit, ruleId: rule.id });
  }
  return { applied, hits, skipped };
}
