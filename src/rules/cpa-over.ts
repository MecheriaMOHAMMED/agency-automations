// 7.2 cpa_over: cost per conversion over the window above the limit, or no conversions at all.
import { formatMoney } from '../domain/money.js';
import type { RuleHit } from '../domain/types.js';
import { activeAdsets, totals, windowRows } from './data.js';
import { intParam, optionalCentsMap } from './params.js';
import { defineRule } from './types.js';

export interface CpaOverParams {
  limitCents: number;
  windowDays: number;
  minSpendCents: number;
  entityLimitsCents: Record<string, number>;
}

export const cpaOver = defineRule<CpaOverParams>({
  type: 'cpa_over',
  parseParams: (raw) => ({
    limitCents: intParam(raw, 'limit_cents', 1),
    windowDays: intParam(raw, 'window_days', 1),
    minSpendCents: intParam(raw, 'min_spend_cents', 0),
    entityLimitsCents: optionalCentsMap(raw, 'entity_limits_cents'),
  }),
  evaluate: (input) => {
    const { windowDays, minSpendCents } = input.params;
    const hits: RuleHit[] = [];
    for (const adset of activeAdsets(input)) {
      const t = totals(windowRows(input, adset.id, windowDays));
      if (t.spendCents < minSpendCents || t.spendCents === 0) continue;
      const limit = input.params.entityLimitsCents[adset.id] ?? input.params.limitCents;
      const base = { ruleType: 'cpa_over' as const, severity: input.severity, clientId: input.client.id, adsetId: adset.id };

      if (t.conversions === 0) {
        hits.push({
          ...base,
          headline: `No conversions in ${windowDays} days (spend ${formatMoney(t.spendCents, input.currency)}, limit ${formatMoney(limit, input.currency)})`,
          observed: { spend_cents: t.spendCents, conversions: 0, cpa_cents: null, limit_cents: limit },
          worseningKey: 'spend_cents',
        });
        continue;
      }
      // Compare spend/conversions > limit without division: spend > limit × conversions.
      if (t.spendCents <= limit * t.conversions) continue;
      const cpa = Math.round(t.spendCents / t.conversions);
      hits.push({
        ...base,
        headline: `CPA ${formatMoney(cpa, input.currency)} over ${windowDays} days (limit ${formatMoney(limit, input.currency)}, spend ${formatMoney(t.spendCents, input.currency)})`,
        observed: { spend_cents: t.spendCents, conversions: t.conversions, cpa_cents: cpa, limit_cents: limit },
        worseningKey: 'cpa_cents',
      });
    }
    return hits;
  },
});
