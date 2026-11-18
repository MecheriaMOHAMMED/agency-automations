// Builds the digest of a stored run, reading names from the store.
import type { Run } from '../domain/types.js';
import type { AlertStore, MetricsStore } from '../store/interfaces.js';
import { buildDigest, type Digest } from './model.js';

export function digestForRun(store: AlertStore & MetricsStore, run: Run, sample: boolean): Digest {
  const clientNames: Record<string, string> = {};
  const adsetNames: Record<string, string> = {};
  for (const c of store.listClients()) {
    clientNames[c.id] = c.name;
    for (const a of store.listAdsets(c.id)) adsetNames[a.id] = a.name;
  }
  return buildDigest({
    run,
    items: store.listRunItems(run.id),
    events: store.listRunEvents(run.id),
    clientNames,
    adsetNames,
    sample,
  });
}
