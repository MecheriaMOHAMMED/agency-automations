// 7.3 no_delivery: an active ad set with zero spend and zero impressions on each of the last N days.
import { windowEnding } from '../domain/dates.js';
import type { RuleHit } from '../domain/types.js';
import { activeAdsets, lastDataDay, rowOn, rowsFor } from './data.js';
import { intParam } from './params.js';
import { defineRule } from './types.js';

export interface NoDeliveryParams {
  days: number;
}

export const noDelivery = defineRule<NoDeliveryParams>({
  type: 'no_delivery',
  parseParams: (raw) => ({ days: intParam(raw, 'days', 1) }),
  evaluate: (input) => {
    const { days } = input.params;
    const dates = windowEnding(lastDataDay(input.checkDate), days);
    const hits: RuleHit[] = [];
    for (const adset of activeAdsets(input)) {
      const rows = rowsFor(input, adset.id);
      const window = dates.map((d) => rowOn(rows, d));
      // A missing day (ad set too new, or data gap) means the rule is not evaluated.
      if (window.some((r) => r === undefined)) continue;
      if (!window.every((r) => r!.spendCents === 0 && r!.impressions === 0)) continue;
      hits.push({
        ruleType: 'no_delivery',
        severity: input.severity,
        clientId: input.client.id,
        adsetId: adset.id,
        headline: `Active, no spend for ${days} days`,
        observed: { days },
        worseningKey: null,
      });
    }
    return hits;
  },
});
