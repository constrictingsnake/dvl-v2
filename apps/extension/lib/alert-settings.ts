// Saving alert settings from the dashboard (full SDK, page context).
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getDb, type Item, type User, type WithId } from '@dvl/firebase';
import { minorDigits } from './formatMoney';

export const REMINDER_OPTIONS = [5, 10, 15, 30, 60] as const;

export interface AlertSettings {
  minutesBefore: number | null;
  priceThreshold: number | null; // minor units
  maxBid: number | null; // minor units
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

/** Auctions only climb, so watch for "above"; a fixed price is worth a drop. */
export const thresholdDirection = (item: Pick<Item, 'listingType'>) =>
  item.listingType === 'bin' ? 'below' : 'above';

/**
 * Save one item's alert settings. Clears the "already sent" mark of whatever
 * changed so it can fire again, and makes the item due now so the poller plans
 * around the new settings (a distant auction may not be checked for hours).
 */
export async function saveAlertSettings(
  uid: string,
  item: WithId<Item>,
  next: AlertSettings,
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if ((item.notify?.minutesBefore ?? null) !== next.minutesBefore) {
    patch['notify.minutesBefore'] = next.minutesBefore;
    patch['notificationState.endingSoonSentAt'] = null;
  }
  if ((item.notify?.priceThreshold ?? null) !== next.priceThreshold) {
    patch['notify.priceThreshold'] = next.priceThreshold;
    patch['notify.priceThresholdDirection'] =
      next.priceThreshold === null ? null : thresholdDirection(item);
    patch['notificationState.priceThresholdSentAt'] = null;
  }
  if ((item.maxBid ?? null) !== next.maxBid) {
    patch.maxBid = next.maxBid;
    patch['notify.onOutbid'] = next.maxBid !== null;
    patch['notificationState.outbidNotifiedPrice'] = null;
  }
  if (Object.keys(patch).length === 0) return;
  if (item.nextPollAt !== null) patch.nextPollAt = serverTimestamp();
  await updateDoc(doc(getDb(), 'users', uid, 'items', item.id), patch);
}

/** The reminder newly added items start with. */
export function subscribeToDefaultReminder(
  uid: string,
  onChange: (minutes: number | null) => void,
): () => void {
  return onSnapshot(
    doc(getDb(), 'users', uid),
    (snap) => onChange((snap.data() as User | undefined)?.defaultNotify?.minutesBefore ?? null),
    () => {}, // signed out mid-listen; the next sign-in resubscribes
  );
}

export const saveDefaultReminder = (uid: string, minutes: number | null) =>
  updateDoc(doc(getDb(), 'users', uid), { 'defaultNotify.minutesBefore': minutes });
