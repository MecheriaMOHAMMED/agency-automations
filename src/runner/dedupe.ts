// SPEC section 9: dedupe, worsening, snooze expiry, self-resolve. Pure: no store, no clock.
import { compareDates } from '../domain/dates.js';
import type { Alert, Observed, RunItemKind } from '../domain/types.js';
import type { EngineHit } from '../rules/index.js';

/** Re-show an open alert when its worsening key moved at least this much in the bad direction. */
export const WORSENING_THRESHOLD = 0.2;
/** Consecutive clean check dates after which an alert resolves. */
export const RESOLVE_AFTER_CLEAN_DAYS = 2;

/** Observed keys where a lower value is worse. Every other worsening key: higher is worse. */
const LOWER_IS_WORSE = new Set(['ctr_pct']);

export const alertKey = (a: { clientId: string; ruleType: string; adsetId: string | null }): string =>
  `${a.clientId}|${a.ruleType}|${a.adsetId ?? ''}`;

export function hasWorsened(shown: Observed, current: Observed, key: string | null): boolean {
  if (key === null) return false;
  const before = shown[key];
  const now = current[key];
  if (typeof before !== 'number' || typeof now !== 'number' || before <= 0) return false;
  return LOWER_IS_WORSE.has(key)
    ? now <= before * (1 - WORSENING_THRESHOLD)
    : now >= before * (1 + WORSENING_THRESHOLD);
}

export interface ReconcileInput {
  checkDate: string;
  hits: readonly EngineHit[];
  /** Stored alerts in status open, acknowledged or snoozed, for the clients that were checked. */
  live: readonly Alert[];
  /** Id for a new alert. Must be unique. */
  newId: (hit: EngineHit) => string;
}

export interface ReconcileItem {
  alert: Alert;
  kind: RunItemKind;
}

export interface ReconcileResult {
  /** Every alert whose stored row changed, in its new state. */
  changed: Alert[];
  /** One entry per hit: new and reshown appear in the digest, suppressed only in the footer count. */
  items: ReconcileItem[];
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const { checkDate } = input;
  const liveByKey = new Map(input.live.map((a) => [alertKey(a), a]));
  const changed: Alert[] = [];
  const items: ReconcileItem[] = [];
  const hitKeys = new Set<string>();

  for (const hit of input.hits) {
    const key = alertKey(hit);
    hitKeys.add(key);
    const stored = liveByKey.get(key);

    if (!stored) {
      const alert: Alert = {
        id: input.newId(hit),
        clientId: hit.clientId,
        adsetId: hit.adsetId,
        ruleId: hit.ruleId,
        ruleType: hit.ruleType,
        severity: hit.severity,
        firstSeen: checkDate,
        lastSeen: checkDate,
        status: 'open',
        observed: hit.observed,
        shownObserved: hit.observed,
        headline: hit.headline,
        snoozedUntil: null,
        cleanDays: 0,
      };
      changed.push(alert);
      items.push({ alert, kind: 'new' });
      continue;
    }

    const updated: Alert = {
      ...stored,
      ruleId: hit.ruleId,
      severity: hit.severity,
      lastSeen: checkDate,
      observed: hit.observed,
      headline: hit.headline,
      cleanDays: 0,
    };

    let kind: RunItemKind = 'suppressed';
    if (stored.status === 'snoozed' && stored.snoozedUntil !== null && compareDates(stored.snoozedUntil, checkDate) < 0) {
      updated.status = 'open';
      updated.snoozedUntil = null;
      kind = 'reshown';
    } else if (stored.status === 'open' && hasWorsened(stored.shownObserved, hit.observed, hit.worseningKey)) {
      kind = 'reshown';
    }
    if (kind === 'reshown') updated.shownObserved = hit.observed;

    changed.push(updated);
    items.push({ alert: updated, kind });
  }

  for (const stored of input.live) {
    if (hitKeys.has(alertKey(stored))) continue;
    const cleanDays = stored.cleanDays + 1;
    const resolved = cleanDays >= RESOLVE_AFTER_CLEAN_DAYS;
    changed.push({
      ...stored,
      cleanDays,
      status: resolved ? 'resolved' : stored.status,
      snoozedUntil: resolved ? null : stored.snoozedUntil,
    });
  }

  return { changed, items };
}
