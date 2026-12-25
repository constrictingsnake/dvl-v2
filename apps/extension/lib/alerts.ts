// Shows the alerts the poller wrote. Runs in the background worker, so it uses
// Firestore Lite (see capture-write.ts).
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore/lite';
import { getLiteDb, type Alert, type WithId } from '@dvl/firebase';
import { listingFromUrl } from '@dvl/adapters';
import { formatMoney } from './formatMoney';

/**
 * Look back this far past the last alert seen. Two saved at nearly the same
 * moment can become visible out of order, and a strict cursor would skip one.
 */
const OVERLAP_MS = 2 * 60_000;

/** How far this browser has got. `seen` covers the overlap. */
interface Position {
  since: number;
  seen: string[];
}

export interface AlertStore {
  get(): Promise<Position | null>;
  set(position: Position): Promise<void>;
}

/** Show every alert that's new to this browser and still matters. */
export async function deliverAlerts(
  uid: string,
  store: AlertStore,
  show: (alert: WithId<Alert>) => Promise<unknown>,
  nowMs: number,
): Promise<void> {
  const position = await store.get();
  if (!position) {
    // First run here: start from now instead of replaying old alerts.
    await store.set({ since: nowMs, seen: [] });
    return;
  }
  const { docs } = await getDocs(
    query(
      collection(getLiteDb(), 'users', uid, 'alerts'),
      where('createdAt', '>', Timestamp.fromMillis(position.since - OVERLAP_MS)),
      orderBy('createdAt'),
      limit(50),
    ),
  );
  const alerts = docs.map((d) => ({ ...(d.data() as Alert), id: d.id }));
  const fresh = alerts.filter((alert) => !position.seen.includes(alert.id));
  if (fresh.length === 0) return;

  // Show first, save second: if the worker dies in between, the same
  // notification id comes back and replaces itself, so nothing is lost.
  for (const alert of fresh) {
    if (alert.relevantUntil.toMillis() > nowMs) await show(alert);
  }
  await store.set({
    since: Math.max(position.since, ...alerts.map((a) => a.createdAt.toMillis())),
    seen: alerts.map((a) => a.id),
  });
}

/** Notification text. The headline is the news; the body says which listing. */
export function alertText(alert: Alert, nowMs: number): { title: string; message: string } {
  const price = formatMoney(alert.price, alert.currency);
  const minutes = alert.endTime
    ? Math.max(1, Math.round((alert.endTime.toMillis() - nowMs) / 60_000))
    : null;
  switch (alert.type) {
    case 'ending_soon':
      return { title: `Ends in ${minutes} min · ${price}`, message: alert.title };
    case 'price':
      return { title: `Price alert · ${price}`, message: alert.title };
    case 'outbid':
      return { title: `Past your max bid · ${price}`, message: alert.title };
  }
}

/** The listing link travels in the notification id, so a click needs no lookup. */
export const notificationId = (alert: WithId<Alert>) => `${alert.id}|${alert.url}`;

export function urlFromNotificationId(id: string): string | null {
  const url = id.slice(id.indexOf('|') + 1);
  return listingFromUrl(url)?.url === url ? url : null;
}
