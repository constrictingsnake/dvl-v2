// Stored money is a whole number in the currency's smallest unit. Only this file
// turns it into text and back.

/** Decimal places a currency uses: 2 for USD, 0 for JPY (whose minor unit is a yen). */
export function minorDigits(currency: string): number {
  const options = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions();
  return options.maximumFractionDigits ?? 2;
}

/**
 * Format minor-units + currency for display, e.g. (123456, 'USD') -> "$1,234.56".
 * Intl handles the currency symbol, grouping, and per-currency minor-unit count.
 */
export function formatMoney(minorUnits: number | null, currency: string): string {
  if (minorUnits == null) return '-';
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(
    minorUnits / 10 ** minorDigits(currency),
  );
}

/**
 * Typed-in money to minor units: "1,234.5" -> 123450 in USD, "2,728" -> 2728 in
 * JPY. Null when blank, and undefined when it isn't a price in that currency.
 * Built from the digits, never via a float.
 */
export function parseMoneyInput(text: string, currency: string): number | null | undefined {
  const trimmed = text.trim().replace(/^[$¥￥]/, '');
  if (trimmed === '') return null;
  const match = trimmed.match(/^(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d+))?$/);
  if (!match) return undefined;
  const digits = minorDigits(currency);
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return undefined;
  return Number.parseInt(match[1].replace(/,/g, '') + fraction.padEnd(digits, '0'), 10);
}

/** Minor units back to plain input text: 123450 -> "1234.50" in USD. */
export function toMoneyInput(minorUnits: number | null | undefined, currency: string): string {
  if (minorUnits == null) return '';
  const digits = minorDigits(currency);
  if (digits === 0) return String(minorUnits);
  const text = String(minorUnits).padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}
