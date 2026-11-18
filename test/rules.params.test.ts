// Phase 3 gate 6: invalid params skip the rule and produce a reason.
import { describe, expect, it } from 'vitest';
import type { WatchRule } from '../src/domain/types.js';
import { RULES, evaluateClient } from '../src/rules/index.js';
import { RULES as DEMO_RULES } from '../src/seed/fixtures.js';
import { DEMO_CHECK_DATE } from '../src/seed/fixtures.js';
import { demoClientData } from './helpers.js';

const reason = (type: keyof typeof RULES, params: Record<string, unknown>) => RULES[type].check(params);

describe('param validation per rule', () => {
  it('accepts the demo params', () => {
    for (const r of DEMO_RULES) expect(reason(r.ruleType, r.params), r.id).toBeNull();
  });

  it('requires the volume guards', () => {
    expect(reason('cpa_over', { limit_cents: 5000, window_days: 5 })).toBe('cpa_over: min_spend_cents is missing');
    expect(reason('ctr_under', { floor_pct: 0.6, window_days: 7 })).toBe('ctr_under: min_impressions is missing');
  });

  it('rejects wrong types, negatives, zero windows and bad entity maps', () => {
    expect(reason('daily_spend_over', { cap_cents: '100', tolerance_pct: 5 })).toBe(
      'daily_spend_over: cap_cents must be an integer',
    );
    expect(reason('daily_spend_over', { cap_cents: 100, tolerance_pct: -1 })).toBe(
      'daily_spend_over: tolerance_pct must be at least 0',
    );
    expect(reason('daily_spend_over', { cap_cents: 100, tolerance_pct: 5, entity_caps_cents: { a: 0 } })).toBe(
      'daily_spend_over: entity_caps_cents.a must be a positive integer',
    );
    expect(reason('cpa_over', { limit_cents: 5000, window_days: 0, min_spend_cents: 0 })).toBe(
      'cpa_over: window_days must be at least 1',
    );
    expect(reason('cpa_over', { limit_cents: 5000, window_days: 2.5, min_spend_cents: 0 })).toBe(
      'cpa_over: window_days must be an integer',
    );
    expect(reason('no_delivery', {})).toBe('no_delivery: days is missing');
    expect(reason('ctr_under', { floor_pct: 0, window_days: 7, min_impressions: 10 })).toBe(
      'ctr_under: floor_pct must be greater than 0',
    );
    expect(reason('budget_pace', { tolerance_pct: 'ten' })).toBe('budget_pace: tolerance_pct must be a number');
    expect(reason('budget_pace', { tolerance_pct: Number.NaN })).toBe('budget_pace: tolerance_pct must be a number');
  });
});

describe('engine skips invalid rules and keeps going', () => {
  const brightDental = () => demoClientData(DEMO_CHECK_DATE).find((d) => d.client.id === 'bright-dental')!;

  it('a cpa_over rule missing its guard is skipped with a reason; the other rules still run', () => {
    const rules: WatchRule[] = DEMO_RULES.map((r) =>
      r.ruleType === 'cpa_over' ? { ...r, params: { limit_cents: 5000, window_days: 5 } } : r,
    );
    const result = evaluateClient(brightDental(), rules);
    expect(result.skipped).toEqual([
      {
        ruleId: 'default-cpa-over', ruleType: 'cpa_over', clientId: 'bright-dental',
        reason: 'cpa_over: min_spend_cents is missing',
      },
    ]);
    expect(result.hits.map((h) => h.ruleType)).toEqual(['ctr_under']);
  });

  it('an unknown rule type is skipped with a reason', () => {
    const bogus = { ...DEMO_RULES[0]!, id: 'bogus', ruleType: 'roas_under' } as unknown as WatchRule;
    const result = evaluateClient(brightDental(), [...DEMO_RULES, bogus]);
    expect(result.skipped).toEqual([
      { ruleId: 'bogus', ruleType: 'roas_under', clientId: 'bright-dental', reason: 'unknown rule type "roas_under"' },
    ]);
    expect(result.hits).toHaveLength(2);
  });

  it('inactive rules are ignored, and an inactive override falls back to the default', () => {
    const rules = DEMO_RULES.map((r) => (r.id === 'nova-no-delivery' ? { ...r, active: false } : r));
    const nova = demoClientData(DEMO_CHECK_DATE).find((d) => d.client.id === 'nova')!;
    const applied = evaluateClient(nova, rules).applied.find((r) => r.ruleType === 'no_delivery');
    expect(applied?.id).toBe('default-no-delivery');

    const noCpa = DEMO_RULES.map((r) => (r.ruleType === 'cpa_over' ? { ...r, active: false } : r));
    expect(evaluateClient(brightDental(), noCpa).hits.map((h) => h.ruleType)).toEqual(['ctr_under']);
  });
});
