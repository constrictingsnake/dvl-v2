// What the screens' buttons do: change the saved data, then ask the worker to
// check right away instead of at its next minute.
import { MAX_ITEMS } from '@dvl/core';
import * as tracking from './tracking';

/** Track a pasted link or the open tab. Throws with a message to show. */
export async function trackLink(link: string): Promise<void> {
  const outcome = await tracking.addItem(link);
  switch (outcome) {
    case 'created':
      return checkSoon();
    case 'already tracked':
      throw new Error('Already tracking this item');
    case 'not a listing':
      throw new Error("That isn't an eBay, Yahoo! Japan or ZenMarket listing");
    case 'full':
      throw new Error(`You can track up to ${MAX_ITEMS} items. Remove one first`);
  }
}

export async function retryItem(id: string): Promise<void> {
  await tracking.retryItem(id);
  checkSoon();
}

export async function saveAlertSettings(id: string, next: tracking.AlertSettings): Promise<void> {
  await tracking.saveAlertSettings(id, next);
  checkSoon();
}

/** If this doesn't get through, the item is still due and the next minute picks it up. */
export function checkSoon(): void {
  void browser.runtime.sendMessage({ type: 'check:now' }).catch(() => {});
}
