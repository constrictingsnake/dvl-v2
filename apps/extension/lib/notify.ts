import type { Alert } from '@dvl/core';
import { listingFromUrl } from '@dvl/adapters';
import { getDb } from './db';
import { formatMoney } from './formatMoney';

/**
 * Show the alerts that checks have saved, then forget them. In that order: if
 * Chrome stops the worker in between, the next run shows the same notification
 * id again, which replaces the first instead of adding another.
 */
export async function showAlerts(
  show: (id: string, text: { title: string; message: string }) => Promise<unknown>,
  now = Date.now(),
): Promise<void> {
  const db = await getDb();
  for (const alert of await db.getAll('alerts')) {
    if (alert.relevantUntil > now) await show(notificationId(alert), alertText(alert, now));
    await db.delete('alerts', alert.id);
  }
}

/** The headline is the news; the body says which listing. */
export function alertText(alert: Alert, now: number): { title: string; message: string } {
  const price = formatMoney(alert.price, alert.currency);
  const message = alert.title;
  switch (alert.type) {
    case 'ending_soon': {
      const minutes = Math.max(1, Math.round(((alert.endTime ?? now) - now) / 60_000));
      return { title: `Ends in ${minutes} min · ${price}`, message };
    }
    case 'price':
      return { title: `Price alert · ${price}`, message };
    case 'outbid':
      return { title: `Past your max bid · ${price}`, message };
  }
}

/** The link travels in the notification's id, so a click needs no lookup. */
export const notificationId = (alert: Pick<Alert, 'id' | 'url'>) => `${alert.id}|${alert.url}`;

export function urlFromNotificationId(id: string): string | null {
  const url = id.slice(id.indexOf('|') + 1);
  return listingFromUrl(url)?.url === url ? url : null;
}
