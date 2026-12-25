import type { ItemData } from '@dvl/adapters';
import type { Item } from '../src/types';

export const NOW = Date.parse('2027-01-10T12:00:00.000Z');
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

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
    id: 'ebay-100000000001',
    url: listing.url,
    site: 'ebay',
    listingType: 'auction',
    createdAt: NOW - 24 * HOUR,
    title: 'Boots',
    imageUrl: 'https://img/api.jpg',
    currency: 'USD',
    currentPrice: 1000,
    buyItNowPrice: null,
    bidCount: 1,
    endTime: NOW + 48 * HOUR,
    status: 'active',
    lastPolled: NOW - HOUR,
    lastReadAt: NOW - HOUR,
    nextPollAt: NOW - MINUTE,
    consecutiveErrorCount: 0,
    lastError: null,
    maxBid: null,
    notify: {
      onOutbid: true,
      minutesBefore: null,
      priceThreshold: null,
      priceThresholdDirection: null,
    },
    notificationState: {
      endingSoonSentAt: null,
      outbidNotifiedPrice: null,
      priceThresholdSentAt: null,
    },
    ...overrides,
  };
}

/** What a manual add looks like before its first poll. */
export const pending = (overrides: Partial<Item> = {}): Item =>
  item({
    title: null,
    imageUrl: null,
    currentPrice: null,
    bidCount: null,
    endTime: null,
    status: 'pending',
    lastPolled: null,
    lastReadAt: null,
    ...overrides,
  });
