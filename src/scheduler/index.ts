// The daily schedule. Once a minute it asks: is it past the agency's check time today, in the agency's
// timezone, and has today's scheduled run not been claimed? Claiming inserts the run row first, under
// the unique "once per workflow, client and period" index, so two processes can never both run it.
// This is one of the few places that reads the wall clock (CLAUDE.md hard rule 2).
import { localTime } from '../domain/localtime.js';
import type { Db } from '../store/db.js';
import { listLiveClients } from '../store/live.js';
import { MAIN_AGENCY_ID, getMainAgency } from '../web/agency.js';
import { runWatcher, type WatcherDeps } from '../watcher/run.js';
import { processReminders, runDueReports, type ReportingDeps } from '../reporting/run.js';

export type TickOutcome = 'no_agency' | 'not_due' | 'nothing_to_check' | 'already_claimed' | 'ran' | 'failed';

export const scheduledRunId = (date: string, checkTime: string): string =>
  `sched-watcher-${date}-${checkTime.replace(':', '')}`;

/**
 * Claims today's scheduled run for this check time. Returns its id, or null when a scheduled run
 * already started today at or after the check time. So moving the time later in the day (07:00 → 11:22,
 * after the 07:00 run) schedules one more run at the new time, while restarts and retries never send
 * a second digest for the same time.
 */
export async function claimScheduledRun(
  db: Db, date: string, checkTime: string, now: Date, timeZone: string,
): Promise<string | null> {
  const earlier = await db.query<{ started_at: string }>(
    `SELECT started_at FROM runs WHERE workflow = 'watcher' AND trigger = 'schedule' AND check_date = $1`, [date],
  );
  if (earlier.some((r) => {
    const at = localTime(new Date(r.started_at), timeZone);
    return at.date === date && at.time >= checkTime;
  })) return null;
  const rows = await db.query<{ id: string }>(
    `INSERT INTO runs (id, workflow, period_key, trigger, check_date, started_at, finished_at, status,
                       clients_checked, clients_failed, agency_id)
     VALUES ($1, 'watcher', $2, 'schedule', $3, $4, $4, 'running', 0, 0, $5)
     ON CONFLICT DO NOTHING RETURNING id`,
    [scheduledRunId(date, checkTime), `${date} ${checkTime}`, date, now.toISOString(), MAIN_AGENCY_ID],
  );
  return rows[0]?.id ?? null;
}

export const isDue = (nowLocalTime: string, checkTime: string): boolean => nowLocalTime >= checkTime;

export async function tick(deps: WatcherDeps): Promise<TickOutcome> {
  const agency = await getMainAgency(deps.db);
  if (!agency) return 'no_agency';
  const now = deps.now();
  const local = localTime(now, agency.timezone);
  if (!isDue(local.time, agency.checkTime)) return 'not_due';
  if ((await listLiveClients(deps.db, { watchedOnly: true })).length === 0) return 'nothing_to_check';
  const runId = await claimScheduledRun(deps.db, local.date, agency.checkTime, now, agency.timezone);
  if (!runId) return 'already_claimed';
  try {
    await runWatcher(deps, { checkDate: local.date, runId });
    return 'ran';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[scheduler] watcher run ${runId} failed: ${message}`);
    await deps.db.query(`UPDATE runs SET status = 'failed', error = $1, finished_at = $2 WHERE id = $3`, [
      'The check stopped before it finished.', deps.now().toISOString(), runId,
    ]);
    return 'failed';
  }
}

/** Reports: generate the ones due now (once per client and period), then reminders and timeouts. */
export async function tickReports(deps: ReportingDeps): Promise<{ created: number; reminded: number; skipped: number }> {
  const created = await runDueReports(deps);
  const { reminded, skipped } = await processReminders(deps);
  return { created, reminded, skipped };
}

/** Starts the once-a-minute loop. Returns a function that stops it. */
export function startScheduler(deps: WatcherDeps & Partial<ReportingDeps>, everyMs = 60_000): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    tick(deps)
      .then(async (outcome) => {
        if (outcome === 'ran' || outcome === 'failed') console.log(`[scheduler] ${outcome}`);
        const r = await tickReports(deps);
        if (r.created || r.reminded || r.skipped) console.log(`[scheduler] reports: ${JSON.stringify(r)}`);
      })
      .catch((err) => console.error(`[scheduler] tick failed: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => {
        busy = false;
      });
  }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
