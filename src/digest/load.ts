// Builds the digest of a stored run, reading names from the store.
import type { Run } from '../domain/types.js';
import type { AlertStore, MetricsStore } from '../store/interfaces.js';
import { buildDigest, type Digest } from './model.js';

export async function digestForRun(store: AlertStore & MetricsStore, run: Run, sample: boolean): Promise<Digest> {
  const clientNames: Record<string, string> = {};
  const adsetNames: Record<string, string> = {};
  for (const c of await store.listClients()) {
    clientNames[c.id] = c.name;
    for (const a of await store.listAdsets(c.id)) adsetNames[a.id] = a.name;
  }
  return buildDigest({
    run,
    items: await store.listRunItems(run.id),
    events: await store.listRunEvents(run.id),
    clientNames,
    adsetNames,
    sample,
  });
}
