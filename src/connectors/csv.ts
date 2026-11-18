// CSV import, for any source without a connector. The user maps columns once; the mapping is saved
// and reused when the next file has the same headers. Errors use the catalogue wording.
import { fail, type TestResult } from '../connections/types.js';
import { isValidDate } from '../domain/dates.js';
import type { Db } from '../store/db.js';
import { slugify, upsertDiscoveredClient, upsertEntities, upsertRows, type LiveRow } from '../store/live.js';

export const CSV_SOURCE = 'csv';
export const CSV_FIELDS = ['date', 'account', 'adset', 'spend', 'impressions', 'clicks', 'conversions'] as const;
export type CsvField = (typeof CSV_FIELDS)[number];
export type CsvMapping = Record<CsvField, string>;

export const CSV_FIELD_LABELS: Record<CsvField, string> = {
  date: 'Date', account: 'Account (client)', adset: 'Ad set or ad group', spend: 'Spend',
  impressions: 'Impressions', clicks: 'Clicks', conversions: 'Conversions',
};

const GUESSES: Record<CsvField, RegExp> = {
  date: /^(date|day|reporting starts|segments\.date)$/i,
  account: /^(account|account name|client|customer|advertiser)$/i,
  adset: /^(ad ?set|ad set name|adset name|ad group|ad group name|campaign)$/i,
  spend: /^(spend|cost|amount spent.*|cost \(.*\))$/i,
  impressions: /^(impressions|impr\.?)$/i,
  clicks: /^(clicks|link clicks)$/i,
  conversions: /^(conversions|results|purchases|leads|conv\.)$/i,
};

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. Also reads semicolons. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

/** Best guess of which header holds each field (empty when unsure). */
export function guessMapping(headers: string[]): CsvMapping {
  const out = {} as CsvMapping;
  for (const f of CSV_FIELDS) out[f] = headers.find((h) => GUESSES[f].test(h.trim())) ?? '';
  return out;
}

export const sameHeaders = (mapping: CsvMapping, headers: string[]): boolean =>
  CSV_FIELDS.every((f) => mapping[f] !== '' && headers.includes(mapping[f]));

/** "1,234.50", "$12.30", "€ 7" and "12" are numbers; anything else is not. */
export function parseNumber(raw: string): number | null {
  const s = raw.replace(/[\s$€£¥₹]/g, '').replace(/,(?=\d{3}(\D|$))/g, '');
  if (s === '' ) return 0;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

export interface CsvImportResult {
  ok: true;
  clients: number;
  rows: number;
  summary: string;
}

/** Validates every row first; nothing is written unless the whole file is good. */
export async function importCsv(db: Db, text: string, mapping: CsvMapping): Promise<CsvImportResult | TestResult> {
  const table = parseCsv(text);
  const headers = table[0] ?? [];
  const body = table.slice(1);
  if (body.length === 0) return fail('csv_empty');
  for (const f of CSV_FIELDS) {
    if (!mapping[f] || !headers.includes(mapping[f])) return fail('csv_missing_column', { field: CSV_FIELD_LABELS[f] });
  }
  const col = (f: CsvField) => headers.indexOf(mapping[f]);

  type Parsed = { account: string; adset: string; row: LiveRow };
  const parsed: Parsed[] = [];
  for (let i = 0; i < body.length; i++) {
    const r = body[i]!;
    const rowNo = String(i + 2);
    const date = r[col('date')] ?? '';
    if (!isValidDate(date)) return fail('csv_bad_date', { row: rowNo, value: date });
    const nums: Record<string, number> = {};
    for (const f of ['spend', 'impressions', 'clicks', 'conversions'] as const) {
      const v = parseNumber(r[col(f)] ?? '');
      if (v === null) return fail('csv_bad_number', { row: rowNo, value: r[col(f)] ?? '' });
      nums[f] = v;
    }
    const account = r[col('account')] || 'Unnamed account';
    const adset = r[col('adset')] || 'Unnamed ad set';
    parsed.push({
      account, adset,
      row: {
        entityId: `csv:${slugify(account)}:${slugify(adset)}`, date,
        spendCents: Math.round(nums.spend! * 100), impressions: Math.round(nums.impressions!),
        clicks: Math.round(nums.clicks!), conversions: Math.round(nums.conversions!),
      },
    });
  }

  const byAccount = new Map<string, Parsed[]>();
  for (const p of parsed) byAccount.set(p.account, [...(byAccount.get(p.account) ?? []), p]);
  let written = 0;
  await db.transaction(async (tx) => {
    for (const [account, items] of byAccount) {
      const clientId = `csv:${slugify(account)}`;
      await upsertDiscoveredClient(tx, { id: clientId, name: account, source: CSV_SOURCE, externalAccountId: slugify(account), watched: true });
      const entities = [...new Map(items.map((p) => [p.row.entityId, p.adset])).entries()].map(([id, name]) => ({
        id, externalId: id, name, status: 'active' as const, startedOn: null,
      }));
      await upsertEntities(tx, clientId, CSV_SOURCE, entities);
      written += await upsertRows(tx, clientId, CSV_SOURCE, items.map((p) => p.row));
    }
  });
  return {
    ok: true, clients: byAccount.size, rows: written,
    summary: `Imported ${written} rows for ${byAccount.size} client${byAccount.size === 1 ? '' : 's'}.`,
  };
}
