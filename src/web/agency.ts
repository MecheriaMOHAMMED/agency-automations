// The agency that owns this instance (one per deployment). The sample agency, when loaded, is separate.
import type { Db } from '../store/db.js';

export const MAIN_AGENCY_ID = 'main';
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'AED', 'SAR', 'MAD', 'DZD', 'TND', 'EGP', 'ZAR', 'INR'];

export interface AgencySettings {
  name: string;
  timezone: string;
  currency: string;
  checkTime: string;
}

/** Every IANA timezone the runtime knows, plus UTC (which Intl leaves out of the list). */
export const timezones = (): string[] => {
  const list = Intl.supportedValuesOf('timeZone');
  return list.includes('UTC') ? list : ['UTC', ...list];
};

export function validateAgency(input: AgencySettings): string | null {
  if (!input.name.trim()) return 'Enter your agency name.';
  if (!timezones().includes(input.timezone)) return 'Pick your timezone from the list.';
  if (!CURRENCIES.includes(input.currency)) return 'Pick your currency from the list.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.checkTime)) return 'Enter the check time like 07:00.';
  return null;
}

export async function getMainAgency(db: Db): Promise<AgencySettings | null> {
  const row = (await db.query<{ name: string; timezone: string; currency: string; check_time: string }>(
    `SELECT name, timezone, currency, check_time FROM agency WHERE id = $1`, [MAIN_AGENCY_ID],
  ))[0];
  return row ? { name: row.name, timezone: row.timezone, currency: row.currency, checkTime: row.check_time } : null;
}

export async function saveMainAgency(db: Db, input: AgencySettings): Promise<string | null> {
  const problem = validateAgency(input);
  if (problem) return problem;
  await db.query(
    `INSERT INTO agency (id, name, timezone, currency, check_time) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, timezone = EXCLUDED.timezone,
       currency = EXCLUDED.currency, check_time = EXCLUDED.check_time`,
    [MAIN_AGENCY_ID, input.name.trim(), input.timezone, input.currency, input.checkTime],
  );
  return null;
}
