// 7.4 ctr_under: click-through rate over the window below the floor. Computed from totals.
import type { RuleHit } from '../domain/types.js';
import { activeAdsets, totals, windowRows } from './data.js';
import { intParam, numParam } from './params.js';
import { defineRule } from './types.js';

export interface CtrUnderParams {
  floorPct: number;
  windowDays: number;
  minImpressions: number;
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

export const ctrUnder = defineRule<CtrUnderParams>({
  type: 'ctr_under',
  parseParams: (raw) => ({
    floorPct: numParam(raw, 'floor_pct', 0, true),
    windowDays: intParam(raw, 'window_days', 1),
    minImpressions: intParam(raw, 'min_impressions', 0),
  }),
  evaluate: (input) => {
    const { floorPct, windowDays, minImpressions } = input.params;
    const hits: RuleHit[] = [];
    for (const adset of activeAdsets(input)) {
      const t = totals(windowRows(input, adset.id, windowDays));
      if (t.impressions < minImpressions || t.impressions === 0) continue;
      // clicks / impressions × 100 < floor, compared without division.
      if (t.clicks * 100 >= floorPct * t.impressions) continue;
      const ctrPct = round2((t.clicks / t.impressions) * 100);
      hits.push({
        ruleType: 'ctr_under',
        severity: input.severity,
        clientId: input.client.id,
        adsetId: adset.id,
        headline: `CTR ${ctrPct.toFixed(2)}% over ${windowDays} days (floor ${floorPct.toFixed(2)}%)`,
        observed: { ctr_pct: ctrPct, floor_pct: floorPct, impressions: t.impressions },
        worseningKey: 'ctr_pct',
      });
    }
    return hits;
  },
});
