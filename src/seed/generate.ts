// Deterministic demo data generator. Same seed, same rows, byte for byte.
import { compareDates, range } from '../domain/dates.js';
import type { DailyMetric } from '../domain/types.js';
import type { SeedWriter } from '../store/interfaces.js';
import {
  ADSETS,
  AGENCY,
  CLIENTS,
  CPM_DOLLARS,
  DATA_FROM,
  DATA_TO,
  EVENTS,
  RULES,
  SEED,
  type AdsetFixture,
  type DayEvent,
} from './fixtures.js';

/** mulberry32 PRNG. Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOISE = 0.08;

/** Uniform in [-0.08, 0.08). */
const noise = (rand: () => number): number => (rand() * 2 - 1) * NOISE;

export function impressionsFor(spendCents: number, platform: AdsetFixture['platform']): number {
  // spend / CPM × 1000, with spend in dollars: (cents / 100) / cpm × 1000 = cents × 10 / cpm
  return Math.round((spendCents * 10) / CPM_DOLLARS[platform]);
}

export function findEvent(adsetId: string, date: string): DayEvent | undefined {
  return EVENTS.find(
    (e) => e.adsetId === adsetId && compareDates(date, e.from) >= 0 && compareDates(date, e.to) <= 0,
  );
}

function dayRow(a: AdsetFixture, date: string, u1: number, u2: number, u3: number): DailyMetric {
  const ev = findEvent(a.id, date);

  const spendCents = ev?.spendCents ?? Math.round(a.baseSpendCents * (1 + u1));
  const conversions = ev?.conversions ?? Math.round(a.baseConv * (1 + u2));
  const impressions = ev?.impressions ?? impressionsFor(spendCents, a.platform);
  const ctr = ev?.ctr ?? (ev?.spendCents !== undefined ? a.ctr : a.ctr * (1 + u3));
  const clicks = Math.round(impressions * ctr);

  return { adsetId: a.id, date, spendCents, impressions, clicks, conversions };
}

/**
 * Generates every metrics row. One PRNG stream, consumed in a fixed order:
 * clients in table order, their ad sets in table order, dates ascending, and u1, u2, u3 for
 * every day of the full span. Draws happen even on event days and on days before an ad set
 * starts, so no event or start date shifts the stream for anything after it.
 */
export function generateMetrics(seed: number = SEED): DailyMetric[] {
  const rand = mulberry32(seed);
  const dates = range(DATA_FROM, DATA_TO);
  const rows: DailyMetric[] = [];

  for (const client of CLIENTS) {
    for (const a of ADSETS.filter((s) => s.clientId === client.id)) {
      const start = a.startDate ?? DATA_FROM;
      for (const date of dates) {
        const u1 = noise(rand);
        const u2 = noise(rand);
        const u3 = noise(rand);
        if (compareDates(date, start) < 0) continue;
        rows.push(dayRow(a, date, u1, u2, u3));
      }
    }
  }
  return rows;
}

export interface SeedSummary {
  clients: number;
  adsets: number;
  metricRows: number;
  rules: number;
}

/** Replaces all agency, client, ad set, metric and rule rows with the demo fixtures. Idempotent. */
export function seedDemo(store: SeedWriter & { transaction<T>(fn: () => T): T }): SeedSummary {
  const metrics = generateMetrics();
  store.transaction(() => {
    store.clearConfigAndMetrics();
    store.insertAgency(AGENCY);
    for (const c of CLIENTS) store.insertClient(c);
    for (const a of ADSETS) {
      store.insertAdset({ id: a.id, clientId: a.clientId, name: a.name, platform: a.platform, status: a.status });
    }
    for (const r of RULES) store.insertRule(r);
    store.insertMetrics(metrics);
  });
  return { clients: CLIENTS.length, adsets: ADSETS.length, metricRows: metrics.length, rules: RULES.length };
}
