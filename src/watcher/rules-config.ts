// The agency's rules as plain sentences with number fields, and the defaults a new agency starts with.
// Form values are validated with the same parsers the rules use (src/rules), so the screen can never
// save a rule the engine would skip.
import type { RuleType, Severity, WatchRule } from '../domain/types.js';
import { RULES } from '../rules/index.js';
import type { Db } from '../store/db.js';
import { MAIN_AGENCY_ID } from '../web/agency.js';

export type FieldKind = 'money' | 'int' | 'number';

export interface RuleField {
  key: string;
  label: string;
  kind: FieldKind;
}

export interface RuleForm {
  type: RuleType;
  title: string;
  severity: Severity;
  /** Sentence with {key} placeholders where the fields go. */
  sentence: string;
  fields: RuleField[];
  defaults: Record<string, number>;
  /** Off by default when the number only makes sense once the agency sets it (caps, CPA limits). */
  activeByDefault: boolean;
}

export const RULE_FORMS: RuleForm[] = [
  {
    type: 'daily_spend_over', title: 'Overspend', severity: 'high',
    sentence: 'Tell me when an ad set spends more than {cap_cents} in one day, allowing {tolerance_pct}% over.',
    fields: [
      { key: 'cap_cents', label: 'daily cap', kind: 'money' },
      { key: 'tolerance_pct', label: 'tolerance', kind: 'number' },
    ],
    defaults: { cap_cents: 30000, tolerance_pct: 5 },
    activeByDefault: false,
  },
  {
    type: 'cpa_over', title: 'CPA over limit', severity: 'high',
    sentence: 'Tell me when the cost per conversion is over {limit_cents} across {window_days} days, once spend passes {min_spend_cents}.',
    fields: [
      { key: 'limit_cents', label: 'CPA limit', kind: 'money' },
      { key: 'window_days', label: 'number of days', kind: 'int' },
      { key: 'min_spend_cents', label: 'minimum spend', kind: 'money' },
    ],
    defaults: { limit_cents: 5000, window_days: 5, min_spend_cents: 20000 },
    activeByDefault: false,
  },
  {
    type: 'no_delivery', title: 'No delivery', severity: 'medium',
    sentence: 'Tell me when an active ad set spends nothing for {days} days in a row.',
    fields: [{ key: 'days', label: 'number of days', kind: 'int' }],
    defaults: { days: 3 },
    activeByDefault: true,
  },
  {
    type: 'ctr_under', title: 'Low CTR', severity: 'medium',
    sentence: 'Tell me when click-through rate is under {floor_pct}% across {window_days} days, once it has {min_impressions} impressions.',
    fields: [
      { key: 'floor_pct', label: 'CTR floor', kind: 'number' },
      { key: 'window_days', label: 'number of days', kind: 'int' },
      { key: 'min_impressions', label: 'minimum impressions', kind: 'int' },
    ],
    defaults: { floor_pct: 0.6, window_days: 7, min_impressions: 2000 },
    activeByDefault: true,
  },
  {
    type: 'budget_pace', title: 'Budget pace', severity: 'medium',
    sentence: 'Tell me when a client is on pace to go over its monthly budget by more than {tolerance_pct}%.',
    fields: [{ key: 'tolerance_pct', label: 'tolerance', kind: 'number' }],
    defaults: { tolerance_pct: 10 },
    activeByDefault: true,
  },
];

export const formFor = (type: RuleType): RuleForm => RULE_FORMS.find((f) => f.type === type)!;
export const defaultRuleId = (type: RuleType): string => `main-${type}`;
export const clientRuleId = (clientId: string, type: RuleType): string => `client-${clientId}-${type}`;

/** Creates the agency's default rules when missing. Safe to call any number of times. */
export async function ensureDefaultRules(db: Db): Promise<void> {
  const agency = await db.query(`SELECT 1 FROM agency WHERE id = $1`, [MAIN_AGENCY_ID]);
  if (agency.length === 0) return;
  for (const f of RULE_FORMS) {
    await db.query(
      `INSERT INTO watch_rules (id, agency_id, client_id, rule_type, params, severity, active)
       VALUES ($1, $2, NULL, $3, $4::jsonb, $5, $6) ON CONFLICT (id) DO NOTHING`,
      [defaultRuleId(f.type), MAIN_AGENCY_ID, f.type, JSON.stringify(f.defaults), f.severity, f.activeByDefault],
    );
  }
}

/** Value shown in a field: money in whole currency units, everything else as stored. */
export function displayValue(field: RuleField, params: Record<string, unknown>): string {
  const v = params[field.key];
  if (typeof v !== 'number') return '';
  return field.kind === 'money' ? String(Math.round(v) / 100) : String(v);
}

export type ParseResult = { ok: true; params: Record<string, number> } | { ok: false; error: string };

/** Turns submitted fields into rule params, then checks them with the rule's own validation. */
export function parseRuleForm(form: RuleForm, values: Record<string, string>): ParseResult {
  const params: Record<string, number> = {};
  for (const f of form.fields) {
    const raw = (values[f.key] ?? '').replace(/[\s,$€£]/g, '');
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n)) return { ok: false, error: `Enter a number for the ${f.label}.` };
    if (f.kind === 'int' && !Number.isInteger(n)) return { ok: false, error: `Use a whole number for the ${f.label}.` };
    params[f.key] = f.kind === 'money' ? Math.round(n * 100) : n;
  }
  const reason = RULES[form.type].check(params);
  if (reason) {
    let text = reason.replace(`${form.type}: `, '');
    for (const f of form.fields) text = text.replace(f.key, `the ${f.label}`);
    return { ok: false, error: `${text.charAt(0).toUpperCase()}${text.slice(1)}.` };
  }
  return { ok: true, params };
}

export async function saveAgencyRule(db: Db, type: RuleType, params: Record<string, number>, active: boolean): Promise<void> {
  await ensureDefaultRules(db);
  await db.query(`UPDATE watch_rules SET params = $1::jsonb, active = $2 WHERE id = $3`, [
    JSON.stringify(params), active, defaultRuleId(type),
  ]);
}

/** Sets or clears a client's own numbers for one rule. A client rule replaces the default entirely. */
export async function saveClientRule(
  db: Db, clientId: string, type: RuleType, value: { params: Record<string, number>; active: boolean } | null,
): Promise<void> {
  const id = clientRuleId(clientId, type);
  if (!value) {
    await db.query(`DELETE FROM watch_rules WHERE id = $1`, [id]);
    return;
  }
  await db.query(
    `INSERT INTO watch_rules (id, agency_id, client_id, rule_type, params, severity, active)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (id) DO UPDATE SET params = EXCLUDED.params, active = EXCLUDED.active`,
    [id, MAIN_AGENCY_ID, clientId, type, JSON.stringify(value.params), formFor(type).severity, value.active],
  );
}

export async function listAgencyRules(db: Db): Promise<WatchRule[]> {
  const rows = await db.query<{ id: string; client_id: string | null; rule_type: RuleType; params: Record<string, unknown>; severity: Severity; active: boolean }>(
    `SELECT * FROM watch_rules WHERE agency_id = $1 ORDER BY seq`, [MAIN_AGENCY_ID],
  );
  return rows.map((r) => ({
    id: r.id, agencyId: MAIN_AGENCY_ID, clientId: r.client_id, ruleType: r.rule_type, params: r.params, severity: r.severity, active: r.active,
  }));
}
