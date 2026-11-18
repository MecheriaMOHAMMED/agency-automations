// "Try with sample data": loads the fictional agency from docs/DEMO_DATA.md next to the real one,
// runs its morning check for the demo date, and removes it again in one click.
import { runCheck, type RunResult } from '../runner/check.js';
import { AGENCY as SAMPLE_AGENCY, DEMO_CHECK_DATE } from '../seed/fixtures.js';
import { seedDemo } from '../seed/generate.js';
import type { PostgresStore } from '../store/postgres.js';

export const SAMPLE_AGENCY_ID = SAMPLE_AGENCY.id;

export async function hasSample(store: PostgresStore): Promise<boolean> {
  return (await store.listAgencies()).some((a) => a.id === SAMPLE_AGENCY_ID);
}

export async function loadSample(store: PostgresStore, now: () => Date): Promise<RunResult> {
  await seedDemo(store);
  return runCheck(
    {
      source: store.forAgency(SAMPLE_AGENCY_ID),
      alerts: store,
      rules: await store.listRules(SAMPLE_AGENCY_ID),
      timestamp: () => now().toISOString(),
      agencyId: SAMPLE_AGENCY_ID,
    },
    DEMO_CHECK_DATE,
  );
}

export async function removeSample(store: PostgresStore): Promise<void> {
  await store.clearSampleData();
}
