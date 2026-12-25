// Reading and changing tracked items. Every change re-reads the item inside its
// own transaction, so a check and an edit at the same moment can't undo each other.
import { MAX_ITEMS, newItem, type Item, type ItemWrite, type PricePoint } from '@dvl/core';
import { listingFromUrl, type Site } from '@dvl/adapters';
import { announce, change, getDb, watch } from './db';
import { readDefaultReminder } from './settings';

const MAX_POINTS = 500;

export const listItems = async (): Promise<Item[]> => (await getDb()).getAll('items');

export const subscribeToItems = (
  onItems: (items: Item[]) => void,
  onError?: (error: Error) => void,
) => watch('items', listItems, onItems, onError);

export type AddOutcome = 'created' | 'already tracked' | 'not a listing' | 'full';

/** Track the listing a link points at. It's due right away, and the first check fills it in. */
export async function addItem(link: string, now = Date.now()): Promise<AddOutcome> {
  const listing = listingFromUrl(link);
  if (!listing) return 'not a listing';
  const minutesBefore = await readDefaultReminder();
  const item = newItem(listing, minutesBefore, now);
  const outcome = await change(['items'], async (tx): Promise<AddOutcome> => {
    const items = tx.objectStore('items');
    if (await items.getKey(item.id)) return 'already tracked';
    if ((await items.count()) >= MAX_ITEMS) return 'full';
    await items.add(item);
    return 'created';
  });
  if (outcome === 'created') announce('items');
  return outcome;
}

/** Change one item from its current state. False if it's gone. */
async function editItem(id: string, edit: (item: Item) => Partial<Item>): Promise<boolean> {
  const found = await change(['items'], async (tx) => {
    const item = await tx.objectStore('items').get(id);
    if (item) await tx.objectStore('items').put({ ...item, ...edit(item), id });
    return item !== undefined;
  });
  if (found) announce('items');
  return found;
}

/** Check an item again as if it were new; it shows as pending until there's an answer. */
export const retryItem = (id: string, now = Date.now()) =>
  editItem(id, () => ({
    status: 'pending',
    consecutiveErrorCount: 0,
    lastError: null,
    nextPollAt: now,
  }));

export interface AlertSettings {
  minutesBefore: number | null;
  priceThreshold: number | null;
  maxBid: number | null;
}

/**
 * Save alert settings. Whatever changed can fire again, and the item becomes due
 * so its next check is planned around the new settings.
 */
export const saveAlertSettings = (id: string, next: AlertSettings, now = Date.now()) =>
  editItem(id, (item) => {
    const notify = { ...item.notify };
    const notificationState = { ...item.notificationState };
    let changed = false;
    if (notify.minutesBefore !== next.minutesBefore) {
      notify.minutesBefore = next.minutesBefore;
      notificationState.endingSoonSentAt = null;
      changed = true;
    }
    if (notify.priceThreshold !== next.priceThreshold) {
      notify.priceThreshold = next.priceThreshold;
      notify.priceThresholdDirection =
        next.priceThreshold === null ? null : thresholdDirection(item);
      notificationState.priceThresholdSentAt = null;
      changed = true;
    }
    if (item.maxBid !== next.maxBid) {
      notify.onOutbid = next.maxBid !== null;
      notificationState.outbidNotifiedPrice = null;
      changed = true;
    }
    if (!changed) return {};
    return {
      notify,
      notificationState,
      maxBid: next.maxBid,
      nextPollAt: item.nextPollAt === null ? null : now, // don't restart a stopped item
    };
  });

/** Auctions only climb, so watch for "above"; a fixed price is worth a drop. */
export const thresholdDirection = (item: Pick<Item, 'listingType'>) =>
  item.listingType === 'bin' ? 'below' : 'above';

/** Delete an item with its price history and any alert still waiting to be shown. */
export async function removeItem(id: string): Promise<void> {
  await change(['items', 'history', 'alerts'], async (tx) => {
    const history = tx.objectStore('history');
    const alerts = tx.objectStore('alerts');
    await tx.objectStore('items').delete(id);
    for (const key of await history.index('item').getAllKeys(ofItem(id))) await history.delete(key);
    for (const key of await alerts.index('item').getAllKeys(id)) await alerts.delete(key);
  });
  announce('items');
}

/** An item's recorded prices, oldest first (the newest 500). */
export async function readHistory(id: string): Promise<PricePoint[]> {
  const points: PricePoint[] = [];
  const index = (await getDb()).transaction('history').store.index('item');
  let cursor = await index.openCursor(ofItem(id), 'prev');
  while (cursor && points.length < MAX_POINTS) {
    const { price, bidCount, recordedAt } = cursor.value;
    points.push({ price, bidCount, recordedAt });
    cursor = await cursor.continue();
  }
  return points.reverse();
}

/** Items to check now, longest overdue first. */
export async function dueItems(site: Site, now: number): Promise<Item[]> {
  return (await getDb()).getAllFromIndex('items', 'due', IDBKeyRange.bound([site], [site, now]));
}

/**
 * Save what a check found, with its price point and alerts, all or nothing.
 * `plan` gets the item as it is now, not as it was when the check began: the
 * user may have edited it since. False if it was removed meanwhile.
 */
export async function saveCheck(id: string, plan: (item: Item) => ItemWrite): Promise<boolean> {
  const found = await change(['items', 'history', 'alerts'], async (tx) => {
    const item = await tx.objectStore('items').get(id);
    if (!item) return false;
    const { patch, history, alerts } = plan(item);
    await tx.objectStore('items').put({ ...item, ...patch, id });
    if (history) await tx.objectStore('history').add({ ...history, itemId: id });
    for (const alert of alerts) {
      await tx.objectStore('alerts').add({ ...alert, itemId: id, id: crypto.randomUUID() });
    }
    return true;
  });
  if (found) announce('items');
  return found;
}

const ofItem = (id: string) => IDBKeyRange.bound([id], [id, Infinity]);
