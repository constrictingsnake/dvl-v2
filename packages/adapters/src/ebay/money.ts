/**
 * Parse a price string into integer minor units (cents) — never a
 * float, per the money invariant. Handles thousands separators and trailing
 * noise: "US $1,234.56" -> 123456, "US $260.00or Best Offer" -> 26000,
 * "US $80" -> 8000. A one-digit fraction is tens-of-cents ("$1.5" -> 150).
 * Throws when no number is present so a drifted/empty price can't write $0.00.
 */
export function parseMoneyToMinorUnits(text: string): number {
  const match = text.replace(/,/g, '').match(/(\d+)(?:\.(\d{1,2}))?/);
  if (!match) throw new Error(`unparseable money: ${JSON.stringify(text)}`);
  const dollars = Number.parseInt(match[1], 10);
  const cents = Number.parseInt((match[2] ?? '').padEnd(2, '0') || '0', 10);
  return dollars * 100 + cents;
}
