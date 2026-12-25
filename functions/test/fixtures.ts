import { Timestamp } from 'firebase-admin/firestore';
import type { Item, ItemData } from '@dvl/firebase/types';

export const NOW = Date.parse('2027-01-10T12:00:00.000Z');
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const ts = (ms: number) => Timestamp.fromMillis(ms);

export const listing: ItemData = {
  url: 'https://www.ebay.com/itm/100000000001',
  site: 'ebay',
  listingType: 'auction',
  title: 'Boots',
  imageUrl: 'https://img/api.jpg',
  currency: 'USD',
  currentPrice: 1000,
  buyItNowPrice: null,
  bidCount: 1,
  endTimeMs: NOW + 48 * HOUR,
  ended: false,
  bidStatus: null,
};

/** An item already polled once and matching `listing`. */
export function item(overrides: Partial<Item> = {}): Item {
  return {
    url: listing.url,
    site: 'ebay',
    listingType: 'auction',
    addedVia: 'capture',
    createdAt: ts(NOW - 24 * HOUR),
    sourceItemId: 'v1|100000000001|0',
    title: 'Boots',
    imageUrl: 'https://img/page.webp',
    currency: 'USD',
    currentPrice: 1000,
    buyItNowPrice: null,
    bidCount: 1,
    endTime: ts(NOW + 48 * HOUR),
    status: 'active',
    bidStatus: 'winning',
    lastPolled: ts(NOW - HOUR),
    nextPollAt: ts(NOW - MINUTE),
    consecutiveErrorCount: 0,
    lastError: null,
    notify: {
      onOutbid: true,
      minutesBefore: 5,
      priceThreshold: null,
      priceThresholdDirection: null,
    },
    notificationState: {
      endingSoonSentAt: null,
      outbidNotifiedPrice: null,
      priceThresholdSentAt: null,
    },
    group: 'boots',
    ...overrides,
  };
}

/** What a manual add looks like before its first poll. */
export const pending = (overrides: Partial<Item> = {}): Item =>
  item({
    addedVia: 'manual',
    sourceItemId: null,
    title: null,
    imageUrl: null,
    currentPrice: null,
    bidCount: null,
    endTime: null,
    status: 'pending',
    lastPolled: null,
    ...overrides,
  });
