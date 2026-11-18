// 7.1 daily_spend_over: yesterday's spend above the ad set's cap plus tolerance.
import { formatMoney } from '../domain/money.js';
import type { RuleHit } from '../domain/types.js';
import { activeAdsets, lastDataDay, rowOn, rowsFor } from './data.js';
import { intParam, numParam, optionalCentsMap } from './params.js';
import { defineRule } from './types.js';

export interface DailySpendOverParams {
  capCents: number;
  tolerancePct: number;
  entityCapsCents: Record<string, number>;
}

export const dailySpendOver = defineRule<DailySpendOverParams>({
  type: 'daily_spend_over',
  parseParams: (raw) => ({
    capCents: intParam(raw, 'cap_cents', 1),
    tolerancePct: numParam(raw, 'tolerance_pct', 0),
    entityCapsCents: optionalCentsMap(raw, 'entity_caps_cents'),
  }),
  evaluate: (input) => {
    const day = lastDataDay(input.checkDate);
    const hits: RuleHit[] = [];
    for (const adset of activeAdsets(input)) {
      const row = rowOn(rowsFor(input, adset.id), day);
      if (!row) continue;
      const cap = input.params.entityCapsCents[adset.id] ?? input.params.capCents;
      const threshold = cap * (1 + input.params.tolerancePct / 100);
      if (row.spendCents <= threshold) continue;
      hits.push({
        ruleType: 'daily_spend_over',
        severity: input.severity,
        clientId: input.client.id,
        adsetId: adset.id,
        headline: `Spent ${formatMoney(row.spendCents, input.currency)} yesterday (cap ${formatMoney(cap, input.currency)})`,
        observed: { spend_cents: row.spendCents, cap_cents: cap },
        worseningKey: 'spend_cents',
      });
    }
    return hits;
  },
});
