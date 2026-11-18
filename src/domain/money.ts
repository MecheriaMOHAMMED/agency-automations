// Money formatting for headlines. Amounts are integer cents everywhere else.

/** Whole dollars with thousands separators: 1164000 -> "$11,640". */
export function formatDollars(cents: number): string {
  const dollars = Math.round(cents / 100);
  const sign = dollars < 0 ? '-' : '';
  const digits = String(Math.abs(dollars));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}$${grouped}`;
}

const SYMBOLS: Record<string, string> = {
  USD: '$', EUR: '€', GBP: '£', CAD: 'CA$', AUD: 'A$', NZD: 'NZ$', INR: '₹', ZAR: 'R',
};

/** Whole units with thousands separators in the agency's currency: 1164000 EUR -> "€11,640". */
export function formatMoney(cents: number, currency = 'USD'): string {
  if (currency === 'USD') return formatDollars(cents);
  const units = Math.round(cents / 100);
  const sign = units < 0 ? '-' : '';
  const grouped = String(Math.abs(units)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const symbol = SYMBOLS[currency];
  return symbol ? `${sign}${symbol}${grouped}` : `${sign}${grouped} ${currency}`;
}
