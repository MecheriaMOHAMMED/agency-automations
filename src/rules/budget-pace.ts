// 7.5 budget_pace: month-to-date spend plus the last 7 days' daily average, projected to month end,
// above the client's monthly budget plus tolerance. Client level (adsetId null).
import { daysRemainingInMonth, isFirstOfMonth, monthStart, subDays } from '../domain/dates.js';
import { formatMoney } from '../domain/money.js';
import type { RuleHit } from '../domain/types.js';
import { lastDataDay, rowsBetween, rowsFor, totals } from './data.js';
import { numParam } from './params.js';
import { defineRule, type ClientData } from './types.js';

export interface BudgetPaceParams {
  tolerancePct: number;
}

/** Spend of every ad set of the client (active or paused) between two dates, inclusive. */
function clientSpend(data: ClientData, from: string, to: string): number {
  let sum = 0;
  for (const a of data.adsets) sum += totals(rowsBetween(rowsFor(data, a.id), from, to)).spendCents;
  return sum;
}

export const budgetPace = defineRule<BudgetPaceParams>({
  type: 'budget_pace',
  parseParams: (raw) => ({ tolerancePct: numParam(raw, 'tolerance_pct', 0) }),
  evaluate: (input) => {
    const C = input.checkDate;
    if (isFirstOfMonth(C)) return [];
    const budget = input.client.monthlyBudgetCents;
    if (budget <= 0) return [];

    const end = lastDataDay(C);
    const mtd = clientSpend(input, monthStart(C), end);
    const avg7 = clientSpend(input, subDays(end, 6), end) / 7;
    const projected = Math.round(mtd + avg7 * daysRemainingInMonth(C));
    if (projected <= budget * (1 + input.params.tolerancePct / 100)) return [];

    const overPct = Math.round((projected / budget - 1) * 100);
    const hit: RuleHit = {
      ruleType: 'budget_pace',
      severity: input.severity,
      clientId: input.client.id,
      adsetId: null,
      headline: `On pace for ${formatMoney(projected, input.currency)} against a ${formatMoney(budget, input.currency)} budget (+${overPct}%)`,
      observed: { mtd_cents: mtd, projected_cents: projected, budget_cents: budget, over_pct: overPct },
      worseningKey: 'projected_cents',
    };
    return [hit];
  },
});
