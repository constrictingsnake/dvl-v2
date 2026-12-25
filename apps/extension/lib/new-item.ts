import type { Item, NotificationPrefs } from '@dvl/firebase';
import type { ListingRef } from '@dvl/adapters';

const NO_ALERTS: NotificationPrefs = {
  onOutbid: false,
  minutesBefore: null,
  priceThreshold: null,
  priceThresholdDirection: null,
};

/**
 * A newly tracked listing. Only its address is known, so it's due right away and
 * the poller fills in the rest. `now` is the calling SDK's serverTimestamp():
 * the dashboard and the worker use different ones.
 */
export const newItem = <T>(
  listing: ListingRef,
  addedVia: Item['addedVia'],
  notify: NotificationPrefs | undefined,
  now: T,
) => ({
  url: listing.url,
  site: listing.site,
  listingType: listing.site === 'yahoo_flea' ? 'bin' : 'auction',
  addedVia,
  createdAt: now,
  title: null,
  imageUrl: null,
  currency: listing.site === 'ebay' ? 'USD' : 'JPY',
  currentPrice: null,
  buyItNowPrice: null,
  bidCount: null,
  endTime: null,
  status: 'pending',
  bidStatus: 'unknown',
  lastPolled: null,
  nextPollAt: now, // the poller's query skips nulls
  consecutiveErrorCount: 0,
  lastError: null,
  maxBid: null,
  notify: notify ?? NO_ALERTS,
  notificationState: {
    endingSoonSentAt: null,
    outbidNotifiedPrice: null,
    priceThresholdSentAt: null,
  },
  group: null,
});
