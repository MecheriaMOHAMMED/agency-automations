// Shared rule contract. Rules are pure: data and params in, hits out. No clock, no I/O.
import type { Adset, Client, DailyMetric, RuleHit, RuleType, Severity } from '../domain/types.js';
import { ParamError, type RawParams } from './params.js';

/** Data a rule sees for one client. `metrics` may contain rows after C-1; rules ignore them. */
export interface ClientData {
  checkDate: string;
  client: Client;
  adsets: readonly Adset[];
  metrics: Readonly<Record<string, readonly DailyMetric[]>>;
  /** ISO currency of the agency, for headlines. Defaults to USD. */
  currency?: string;
}

export interface RuleInput<P> extends ClientData {
  params: P;
  severity: Severity;
}

export interface RuleDefinition<P> {
  type: RuleType;
  parseParams(raw: RawParams): P;
  evaluate(input: RuleInput<P>): RuleHit[];
}

export type RuleOutcome = { ok: true; hits: RuleHit[] } | { ok: false; reason: string };

/** A rule with its param type closed over, so rules of different param types share one registry. */
export interface RunnableRule {
  type: RuleType;
  /** Validates params only. Returns a reason when invalid, null when valid. */
  check(raw: RawParams): string | null;
  run(raw: RawParams, data: ClientData, severity: Severity): RuleOutcome;
}

export function defineRule<P>(def: RuleDefinition<P>): RunnableRule {
  const parse = (raw: RawParams): { ok: true; params: P } | { ok: false; reason: string } => {
    try {
      return { ok: true, params: def.parseParams(raw) };
    } catch (err) {
      if (err instanceof ParamError) return { ok: false, reason: `${def.type}: ${err.message}` };
      throw err;
    }
  };
  return {
    type: def.type,
    check: (raw) => {
      const p = parse(raw);
      return p.ok ? null : p.reason;
    },
    run: (raw, data, severity) => {
      const p = parse(raw);
      if (!p.ok) return p;
      return { ok: true, hits: def.evaluate({ ...data, params: p.params, severity }) };
    },
  };
}
