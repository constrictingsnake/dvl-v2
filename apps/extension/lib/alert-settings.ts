// Saving alert settings from the dashboard (full SDK, page context).
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getDb, type Item, type User, type WithId } from '@dvl/firebase';

export const REMINDER_OPTIONS = [5, 10, 15, 30, 60] as const;

export interface AlertSettings {
  minutesBefore: number | null;
  priceThreshold: number | null; // minor units
  maxBid: number | null; // minor units
}

/**
 * Typed-in money to minor units: "1,234.5" -> 123450. Null when blank, and
 * undefined when it isn't a price. Built from the digits, never via a float.
 */
export function parseMoneyInput(text: string): number | null | undefined {
  const trimmed = text.trim().replace(/^\$/, '');
  if (trimmed === '') return null;
  const match = trimmed.match(/^(\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?$/);
  if (!match) return undefined;
  const whole = Number.parseInt(match[1].replace(/,/g, ''), 10);
  return whole * 100 + Number.parseInt((match[2] ?? '').padEnd(2, '0'), 10);
}

/** Minor units back to plain input text: 123450 -> "1234.50". */
export const toMoneyInput = (cents: number | null | undefined): string =>
  cents == null ? '' : `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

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
