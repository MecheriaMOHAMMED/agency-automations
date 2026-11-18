// Money formatting for headlines. Amounts are integer cents everywhere else.

/** Whole dollars with thousands separators: 1164000 -> "$11,640". */
export function formatDollars(cents: number): string {
  const dollars = Math.round(cents / 100);
  const sign = dollars < 0 ? '-' : '';
  const digits = String(Math.abs(dollars));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}$${grouped}`;
}
