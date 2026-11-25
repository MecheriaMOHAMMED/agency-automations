// Loads the 14 days behind each alert of a run and turns them into sparklines (src/digest/spark.ts).
import { buildSpark, SPARK_DAYS, type Spark } from '../digest/spark.js';
import { monthStart, subDays } from '../domain/dates.js';
import type { DailyMetric, Run } from '../domain/types.js';
import type { AlertStore, MetricsStore } from '../store/interfaces.js';

export async function loadSparks(store: AlertStore & MetricsStore, run: Run, currency: string): Promise<Record<string, Spark>> {
  const end = subDays(run.checkDate, 1);
  const from = [subDays(end, SPARK_DAYS - 1), monthStart(end)].sort()[0]!;
  const clients = new Map((await store.listClients()).map((c) => [c.id, c]));
  const rowsOf = new Map<string, DailyMetric[]>();
  const metrics = async (adsetId: string) => {
    let r = rowsOf.get(adsetId);
    if (!r) rowsOf.set(adsetId, (r = await store.getMetrics(adsetId, from, end)));
    return r;
  };
  const out: Record<string, Spark> = {};
  for (const item of await store.listRunItems(run.id)) {
    if (item.kind === 'suppressed') continue;
    let rows: DailyMetric[] = [];
    if (item.adsetId) rows = await metrics(item.adsetId);
    else for (const a of await store.listAdsets(item.clientId)) rows.push(...(await metrics(a.id)));
    out[item.alertId] = buildSpark({
      ruleType: item.ruleType, observed: item.observed as Record<string, unknown>, checkDate: run.checkDate, currency, rows,
      monthlyBudgetCents: clients.get(item.clientId)?.monthlyBudgetCents,
    });
  }
  return out;
}
