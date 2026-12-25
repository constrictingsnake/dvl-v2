// What a card says about an item that stopped updating, and how fresh its data is.
import type { FsTimestamp, Item } from '@dvl/firebase';

export interface Problem {
  text: string;
  /** False when checking again can't help. */
  canRetry: boolean;
}

/** The poller's stored error in plain words, or null if the item is fine. */
export function itemProblem(item: Pick<Item, 'status' | 'lastError'>): Problem | null {
  if (item.status !== 'stale' && item.status !== 'error') return null;
  const error = item.lastError ?? '';
  if (error === 'not a trackable listing') {
    return { text: "This isn't a listing we can track", canRetry: false };
  }
  const text = reason(error);
  // stale = the poller is still trying; error = it has given up
  return {
    text: item.status === 'stale' ? `${text}, still trying` : `${text}, stopped checking`,
    canRetry: true,
  };
}

function reason(error: string): string {
  if (error === 'listing not found') return 'Listing not found';
  if (/^request failed|HTTP \d{3}/.test(error)) return "The site didn't respond";
  if (/^eBay \d+/.test(error)) return 'eBay returned an error';
  return "Couldn't read the page";
}

/** When the shown data was last known good. lastPolled also moves on failed checks. */
export function lastUpdated(
  item: Pick<Item, 'lastReadAt' | 'lastPolled' | 'consecutiveErrorCount' | 'status'>,
): FsTimestamp | null {
  if (item.lastReadAt) return item.lastReadAt;
  // Items from before lastReadAt existed.
  return item.status === 'active' && item.consecutiveErrorCount === 0 ? item.lastPolled : null;
}
