import { Timestamp } from 'firebase-admin/firestore';
import type { Alert, AlertType, Item, NotificationState } from '@dvl/firebase/types';
import { REMINDER_LEAD_MS } from './schedule';

/** An alert before it's saved; the write adds the item id and server time. */
export type NewAlert = Omit<Alert, 'itemId' | 'createdAt'>;

/** Buy It Now listings have no end, so their alerts stay useful for a day. */
const NO_END_RELEVANT_MS = 24 * 60 * 60_000;

const isNumber = (value: unknown): value is number => typeof value === 'number';

/**
 * Which alerts are due for an item, given its state AFTER this poll. `state` is
 * the new notificationState, or null if nothing changed. Each alert goes out
 * once; changing its setting in the dashboard clears the "sent" mark.
 */
export function planAlerts(
  item: Item,
  nowMs: number,
): { alerts: NewAlert[]; state: NotificationState | null } {
  const { notify, currentPrice, maxBid } = item;
  if (item.status !== 'active' || !notify || !isNumber(currentPrice)) {
    return { alerts: [], state: null };
  }
  const sent: NotificationState = {
    endingSoonSentAt: item.notificationState?.endingSoonSentAt ?? null,
    outbidNotifiedPrice: item.notificationState?.outbidNotifiedPrice ?? null,
    priceThresholdSentAt: item.notificationState?.priceThresholdSentAt ?? null,
  };
  const next = { ...sent };
  const now = Timestamp.fromMillis(nowMs);
  const due: AlertType[] = [];

  if (isNumber(notify.minutesBefore) && notify.minutesBefore > 0 && item.endTime) {
    const remaining = item.endTime.toMillis() - nowMs;
    const inWindow = remaining <= notify.minutesBefore * 60_000 + REMINDER_LEAD_MS;
    if (inWindow && remaining > 0 && !sent.endingSoonSentAt) {
      due.push('ending_soon');
      next.endingSoonSentAt = now;
    } else if (!inWindow && sent.endingSoonSentAt) {
      next.endingSoonSentAt = null; // the end moved later, so remind again
    }
  }

  if (isNumber(notify.priceThreshold) && !sent.priceThresholdSentAt) {
    const crossed =
      notify.priceThresholdDirection === 'below'
        ? currentPrice <= notify.priceThreshold
        : currentPrice >= notify.priceThreshold;
    if (crossed) {
      due.push('price');
      next.priceThresholdSentAt = now;
    }
  }

  // Strictly above: at exactly your max, you may still hold the tie.
  if (
    notify.onOutbid &&
    isNumber(maxBid) &&
    currentPrice > maxBid &&
    sent.outbidNotifiedPrice === null
  ) {
    due.push('outbid');
    next.outbidNotifiedPrice = currentPrice;
  }

  const changed = (Object.keys(next) as (keyof NotificationState)[]).some(
    (key) => next[key] !== sent[key],
  );
  return {
    alerts: due.map((type) => ({
      type,
      title: item.title ?? 'Tracked listing',
      url: item.url,
      price: currentPrice,
      currency: item.currency,
      endTime: item.endTime,
      relevantUntil: item.endTime ?? Timestamp.fromMillis(nowMs + NO_END_RELEVANT_MS),
    })),
    state: changed ? next : null,
  };
}
