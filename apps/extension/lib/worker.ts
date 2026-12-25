// Browser wiring for the background worker: when to check, notifications, clicks.
import {
  createEbayClient,
  ebaySource,
  yahooAuctionSource,
  yahooFleaSource,
  type ListingSource,
} from '@dvl/core';
import type { Site } from '@dvl/adapters';
import { oneAtATime, runChecks } from './check-loop';
import { cleanUp } from './housekeeping';
import { showAlerts, urlFromNotificationId } from './notify';
import { ebayTokens, readEbayKeys } from './settings';

const ALARM = 'check';

async function sources(): Promise<Partial<Record<Site, ListingSource>>> {
  const keys = await readEbayKeys();
  return {
    yahoo: yahooAuctionSource(),
    yahoo_flea: yahooFleaSource(),
    ...(keys && { ebay: ebaySource(createEbayClient({ ...keys, tokens: ebayTokens })) }),
  };
}

const show = (id: string, text: { title: string; message: string }) =>
  browser.notifications.create(id, {
    type: 'basic',
    iconUrl: browser.runtime.getURL('/icon/128.png'),
    ...text,
  });

/** Safe to call at any time; overlapping calls share one run. */
export const checkNow = oneAtATime(async () => {
  try {
    // One at a time, or two sites finishing together could show an alert twice.
    let showing = showAlerts(show); // any left from a run Chrome cut short
    const onSaved = () => (showing = showing.catch(() => {}).then(() => showAlerts(show)));
    if (navigator.onLine) {
      await runChecks({
        sources: await sources(),
        onSaved,
        // Chrome stops a worker after 30 s without one of these calls.
        keepAlive: () => browser.runtime.getPlatformInfo(),
      });
    }
    await showing;
    await cleanUp();
  } catch (e) {
    console.warn('[checks] run failed', e);
  }
});

async function openListing(id: string): Promise<void> {
  const url = urlFromNotificationId(id);
  void browser.notifications.clear(id);
  if (!url) return;
  // On a Mac, Chrome can be running with no window for a tab to open in.
  await browser.tabs.create({ url }).catch(() => browser.windows.create({ url }));
}

/** Call synchronously when the worker starts: Chrome drops events with no listener yet. */
export function startWorker(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void checkNow();
  });
  browser.runtime.onStartup.addListener(() => void checkNow());
  browser.notifications.onClicked.addListener((id) => void openListing(id));
  // The worker restarts often; recreating the alarm would keep resetting it.
  void browser.alarms.get(ALARM).then((existing) => {
    if (!existing) void browser.alarms.create(ALARM, { periodInMinutes: 1 });
  });
}
