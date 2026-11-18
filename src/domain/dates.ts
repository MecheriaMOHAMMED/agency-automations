// Calendar maths on YYYY-MM-DD strings. No clock, no Date objects, no time zones:
// every date is already a calendar day in the agency timezone.

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface Ymd {
  y: number;
  m: number;
  d: number;
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function parse(date: string): Ymd {
  const match = DATE_RE.exec(date);
  if (!match) throw new Error(`Invalid date "${date}", expected YYYY-MM-DD`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
    throw new Error(`Invalid date "${date}"`);
  }
  return { y, m, d };
}

function format({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Days since 1970-01-01 (proleptic Gregorian). Algorithm: H. Hinnant, days_from_civil.
function toDayNumber({ y, m, d }: Ymd): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function fromDayNumber(n: number): Ymd {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return { y, m, d };
}

export function isValidDate(date: string): boolean {
  try {
    parse(date);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: string, n: number): string {
  return format(fromDayNumber(toDayNumber(parse(date)) + n));
}

export function subDays(date: string, n: number): string {
  return addDays(date, -n);
}

/** Signed number of days from `from` to `to` (to - from). */
export function diffDays(from: string, to: string): number {
  return toDayNumber(parse(to)) - toDayNumber(parse(from));
}

export function compareDates(a: string, b: string): number {
  return Math.sign(diffDays(b, a));
}

export function monthStart(date: string): string {
  const { y, m } = parse(date);
  return format({ y, m, d: 1 });
}

export function monthEnd(date: string): string {
  const { y, m } = parse(date);
  return format({ y, m, d: daysInMonth(y, m) });
}

export function isFirstOfMonth(date: string): boolean {
  return parse(date).d === 1;
}

/** Days from `date` to the last day of its month, both inclusive. */
export function daysRemainingInMonth(date: string): number {
  return diffDays(date, monthEnd(date)) + 1;
}

/** Every date from `from` to `to`, inclusive. Empty if `to` is before `from`. */
export function range(from: string, to: string): string[] {
  const start = toDayNumber(parse(from));
  const end = toDayNumber(parse(to));
  const out: string[] = [];
  for (let n = start; n <= end; n++) out.push(format(fromDayNumber(n)));
  return out;
}

/** The `days` dates ending at `end`, inclusive, oldest first. */
export function windowEnding(end: string, days: number): string[] {
  if (days < 1) return [];
  return range(subDays(end, days - 1), end);
}
