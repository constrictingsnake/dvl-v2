import { itemDocId, type ListingRef } from '@dvl/adapters';
import type { Item } from './types';

/** A newly tracked listing. Only its address is known; the first check fills in the rest. */
export const newItem = (listing: ListingRef, minutesBefore: number | null, now: number): Item => ({
  id: itemDocId(listing.site, listing.id),
  url: listing.url,
  site: listing.site,
  listingType: listing.site === 'yahoo_flea' ? 'bin' : 'auction',
  createdAt: now,
  title: null,
  imageUrl: null,
  currency: listing.site === 'ebay' ? 'USD' : 'JPY',
  currentPrice: null,
  buyItNowPrice: null,
  bidCount: null,
  endTime: null,
  status: 'pending',
  lastPolled: null,
  lastReadAt: null,
  nextPollAt: now,
  consecutiveErrorCount: 0,
  lastError: null,
  maxBid: null,
  notify: { onOutbid: false, minutesBefore, priceThreshold: null, priceThresholdDirection: null },
  notificationState: {
    endingSoonSentAt: null,
    outbidNotifiedPrice: null,
    priceThresholdSentAt: null,
  },
});
