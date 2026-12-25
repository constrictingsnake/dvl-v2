// Money formatting for the UI edge (step 6). Storage is integer MINOR UNITS
// (cents) + ISO 4217 currency (see types.ts); this is the ONLY place minor
// units become display amounts. Returns a placeholder for null (a `pending` item
// has no price until the poller hydrates it).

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
