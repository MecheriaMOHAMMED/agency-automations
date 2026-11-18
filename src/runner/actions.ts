// Acknowledge and snooze. They only change alert state in our own store, never an ad account.
import { addDays } from '../domain/dates.js';
import type { Alert } from '../domain/types.js';
import type { AlertStore } from '../store/interfaces.js';

export type ActionResult = { ok: true; alert: Alert } | { ok: false; reason: string };

const LIVE = new Set(['open', 'acknowledged', 'snoozed']);

async function liveAlert(store: AlertStore, id: string): Promise<ActionResult> {
  const alert = await store.getAlert(id);
  if (!alert) return { ok: false, reason: `No alert with id ${id}.` };
  if (!LIVE.has(alert.status)) return { ok: false, reason: `Alert ${id} is ${alert.status}.` };
  return { ok: true, alert };
}

export async function acknowledge(store: AlertStore, id: string): Promise<ActionResult> {
  const found = await liveAlert(store, id);
  if (!found.ok) return found;
  await store.acknowledgeAlert(id);
  return { ok: true, alert: (await store.getAlert(id))! };
}

/**
 * Hides an alert for `days` check dates after the date it was last seen. With days = 3 and
 * last seen 2026-11-15, it stays hidden on 11-16, 11-17 and 11-18 and is shown again on 11-19
 * if it still fires.
 */
export async function snooze(store: AlertStore, id: string, days: number): Promise<ActionResult> {
  if (!Number.isInteger(days) || days < 1) return { ok: false, reason: '--days must be a whole number of at least 1.' };
  const found = await liveAlert(store, id);
  if (!found.ok) return found;
  await store.snoozeAlert(id, addDays(found.alert.lastSeen, days));
  return { ok: true, alert: (await store.getAlert(id))! };
}
