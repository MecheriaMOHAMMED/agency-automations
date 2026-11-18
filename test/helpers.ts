// Test helpers: demo data as in-memory ClientData, and small synthetic fixtures for edge tests.
import { range } from '../src/domain/dates.js';
import type { Adset, Client, DailyMetric } from '../src/domain/types.js';
import type { ClientData } from '../src/rules/index.js';
import { ADSETS, CLIENTS } from '../src/seed/fixtures.js';
import { generateMetrics } from '../src/seed/generate.js';

const demoRows = generateMetrics();
const demoByAdset: Record<string, DailyMetric[]> = {};
for (const r of demoRows) (demoByAdset[r.adsetId] ??= []).push(r);

const strip = ({ id, clientId, name, platform, status }: Adset): Adset => ({ id, clientId, name, platform, status });

/** Demo data for every client as the engine would see it on `checkDate`. */
export function demoClientData(checkDate: string): ClientData[] {
  return CLIENTS.map((client) => {
    const adsets = ADSETS.filter((a) => a.clientId === client.id).map(strip);
    const metrics = Object.fromEntries(adsets.map((a) => [a.id, demoByAdset[a.id] ?? []]));
    return { checkDate, client, adsets, metrics };
  });
}

export const testClient = (over: Partial<Client> = {}): Client => ({
  id: 'c1', agencyId: 'ag', name: 'Client One', slug: 'client-one',
  monthlyBudgetCents: 300000, owner: 'Owner', ...over,
});

export const testAdset = (over: Partial<Adset> = {}): Adset => ({
  id: 'a1', clientId: 'c1', name: 'Ad set one', platform: 'meta', status: 'active', ...over,
});

export type DayValues = Partial<Omit<DailyMetric, 'adsetId' | 'date'>>;

/** One row per date from `from` to `to`, with the given values (defaults: a quiet normal day). */
export function days(adsetId: string, from: string, to: string, v: DayValues = {}): DailyMetric[] {
  return range(from, to).map((date) => ({
    adsetId, date,
    spendCents: v.spendCents ?? 10000,
    impressions: v.impressions ?? 10000,
    clicks: v.clicks ?? 100,
    conversions: v.conversions ?? 5,
  }));
}

/** ClientData for one client and the given ad sets and rows. */
export function clientData(
  checkDate: string,
  rows: DailyMetric[],
  opts: { adsets?: Adset[]; client?: Partial<Client> } = {},
): ClientData {
  const adsets = opts.adsets ?? [testAdset()];
  const metrics: Record<string, DailyMetric[]> = {};
  for (const a of adsets) metrics[a.id] = [];
  for (const r of rows) (metrics[r.adsetId] ??= []).push(r);
  for (const list of Object.values(metrics)) list.sort((x, y) => (x.date < y.date ? -1 : 1));
  return { checkDate, client: testClient(opts.client), adsets, metrics };
}
