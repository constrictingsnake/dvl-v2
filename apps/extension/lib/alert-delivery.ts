// Browser wiring for lib/alerts.ts: a one-minute alarm, notifications, clicks.
import { getFirebaseAuth } from '@dvl/firebase';
import {
  alertText,
  deliverAlerts,
  notificationId,
  urlFromNotificationId,
  type AlertStore,
} from './alerts';

const ALARM = 'alerts';
const STORAGE_KEY = 'alertPosition';

// Tied to the account, so signing in as someone else starts fresh.
const storeFor = (uid: string): AlertStore => ({
  async get() {
    const saved = (await browser.storage.local.get(STORAGE_KEY))[STORAGE_KEY] as
      | { uid: string; since: number; seen: string[] }
      | undefined;
    return saved?.uid === uid ? saved : null;
  },
  set: (position) => browser.storage.local.set({ [STORAGE_KEY]: { uid, ...position } }),
});

async function checkAlerts(): Promise<void> {
  const auth = getFirebaseAuth();
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  await deliverAlerts(
    uid,
    storeFor(uid),
    (alert) =>
      browser.notifications.create(notificationId(alert), {
        type: 'basic',
        iconUrl: browser.runtime.getURL('/icon/128.png'),
        ...alertText(alert, Date.now()),
      }),
    Date.now(),
  );
}

async function openListing(id: string): Promise<void> {
  const url = urlFromNotificationId(id);
  void browser.notifications.clear(id);
  if (!url) return;
  // On a Mac, Chrome can be running with no window for a tab to open in.
  await browser.tabs.create({ url }).catch(() => browser.windows.create({ url }));
}

/** Call synchronously at worker start: Chrome drops events with no listener yet. */
export function startAlertDelivery(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== ALARM) return;
    checkAlerts().catch((error: unknown) => console.warn('[alerts] check failed', error));
  });
  browser.notifications.onClicked.addListener((id) => void openListing(id));

  // The worker restarts often; recreating the alarm would keep resetting it.
  void browser.alarms.get(ALARM).then((existing) => {
    if (!existing) void browser.alarms.create(ALARM, { periodInMinutes: 1 });
  });
}

/** Forget the position on sign-out. */
export const clearAlertPosition = () => browser.storage.local.remove(STORAGE_KEY);
