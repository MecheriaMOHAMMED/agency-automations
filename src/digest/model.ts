// Turns a stored run into a digest model that every renderer shares. Pure.
import type { RuleType, Run, RunEvent, RunItem, Severity } from '../domain/types.js';
import { parseEventDetail } from '../runner/check.js';

export const SAMPLE_LABEL = 'Sample data';

export const CATEGORY_LABELS: Record<RuleType, string> = {
  daily_spend_over: 'Overspend',
  cpa_over: 'CPA over limit',
  no_delivery: 'No delivery',
  ctr_under: 'Low CTR',
  budget_pace: 'Budget pace',
};

const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1 };

export interface DigestItem {
  alertId: string;
  ruleType: RuleType;
  category: string;
  severity: Severity;
  /** Ad set name, or "Monthly budget" for client-level alerts. */
  subject: string;
  headline: string;
}

export interface DigestGroup {
  clientId: string;
  clientName: string;
  items: DigestItem[];
}

export interface FailedAccount {
  clientName: string;
  reason: string;
}

export interface SkippedRuleNote {
  ruleType: string;
  reason: string;
}

interface DigestBase {
  checkDate: string;
  sample: boolean;
}

export type Digest =
  | (DigestBase & { kind: 'did_not_run' })
  | (DigestBase & { kind: 'all_clear'; accounts: number })
  | (DigestBase & {
      kind: 'report';
      /** Accounts that were checked (failed accounts excluded). */
      accounts: number;
      failed: FailedAccount[];
      groups: DigestGroup[];
      alertCount: number;
      clearCount: number;
      suppressedCount: number;
      skippedRules: SkippedRuleNote[];
    });

export interface DigestInput {
  run: Run;
  items: readonly RunItem[];
  events: readonly RunEvent[];
  clientNames: Readonly<Record<string, string>>;
  adsetNames: Readonly<Record<string, string>>;
  sample: boolean;
}

export function buildDigest(input: DigestInput): Digest {
  const { run, sample } = input;
  const base = { checkDate: run.checkDate, sample };
  if (run.clientsChecked === 0) return { ...base, kind: 'did_not_run' };

  const failed: FailedAccount[] = [];
  const skippedByRule = new Map<string, SkippedRuleNote>();
  for (const e of input.events) {
    const d = parseEventDetail(e.detail);
    if (d?.kind === 'client_failed') failed.push({ clientName: d.clientName, reason: d.reason });
    if (d?.kind === 'rule_skipped' && !skippedByRule.has(d.ruleId)) {
      const prefix = `${d.ruleType}: `;
      const reason = d.reason.startsWith(prefix) ? d.reason.slice(prefix.length) : d.reason;
      skippedByRule.set(d.ruleId, { ruleType: d.ruleType, reason });
    }
  }
  const skippedRules = [...skippedByRule.values()];

  const shown = input.items.filter((i) => i.kind !== 'suppressed');
  const suppressedCount = input.items.length - shown.length;
  const clientsWithHits = new Set(input.items.map((i) => i.clientId));

  if (input.items.length === 0 && failed.length === 0 && skippedRules.length === 0) {
    return { ...base, kind: 'all_clear', accounts: run.clientsChecked };
  }

  const byClient = new Map<string, DigestItem[]>();
  for (const i of shown) {
    const list = byClient.get(i.clientId) ?? [];
    list.push({
      alertId: i.alertId,
      ruleType: i.ruleType,
      category: CATEGORY_LABELS[i.ruleType] ?? i.ruleType,
      severity: i.severity,
      subject: i.adsetId === null ? 'Monthly budget' : (input.adsetNames[i.adsetId] ?? i.adsetId),
      headline: i.headline,
    });
    byClient.set(i.clientId, list);
  }

  const groups: DigestGroup[] = [...byClient.entries()].map(([clientId, items]) => ({
    clientId,
    clientName: input.clientNames[clientId] ?? clientId,
    items: [...items].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]),
  }));
  const topRank = (g: DigestGroup) => Math.min(...g.items.map((i) => SEVERITY_RANK[i.severity]));
  groups.sort(
    (a, b) => topRank(a) - topRank(b) || b.items.length - a.items.length || a.clientName.localeCompare(b.clientName, 'en'),
  );

  return {
    ...base,
    kind: 'report',
    accounts: run.clientsChecked,
    failed,
    groups,
    alertCount: shown.length,
    clearCount: run.clientsChecked - clientsWithHits.size,
    suppressedCount,
    skippedRules,
  };
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
