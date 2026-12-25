import type { ListingType, Site } from '@dvl/adapters';

// What the extension stores. Money is a whole number in the currency's smallest
// unit (cents, yen), never a float. Times are epoch milliseconds.

/**
 * pending: just added, not checked yet. active: live. ended: closed or gone.
 * stale: the last few checks failed. error: gave up (see lastError).
 */
export type ItemStatus = 'pending' | 'active' | 'ended' | 'stale' | 'error';

export interface NotificationPrefs {
  /** Notify when the price passes Item.maxBid. */
  onOutbid: boolean;
  /** Minutes before the end. null = off. */
  minutesBefore: number | null;
  priceThreshold: number | null;
  priceThresholdDirection: 'above' | 'below' | null;
}

/** What was already sent, so each alert goes out once. */
export interface NotificationState {
  endingSoonSentAt: number | null;
  /** Price when the alert went out. */
  outbidNotifiedPrice: number | null;
  priceThresholdSentAt: number | null;
}

export interface Item {
  /** itemDocId(site, listing id), so one listing can't be stored twice. */
  id: string;
  url: string;
  site: Site;
  listingType: ListingType;
  createdAt: number;

  // From the site; empty until the first check.
  title: string | null;
  imageUrl: string | null;
  currency: string; // ISO 4217
  currentPrice: number | null;
  buyItNowPrice: number | null;
  bidCount: number | null;
  endTime: number | null;
  status: ItemStatus;

  lastPolled: number | null; // last check, successful or not
  lastReadAt: number | null; // last check that got data
  /** The only thing that decides checking: set = check once due, null = never. */
  nextPollAt: number | null;
  consecutiveErrorCount: number;
  lastError: string | null;

  /** What the user says they bid at most. */
  maxBid: number | null;
  notify: NotificationPrefs;
  notificationState: NotificationState;
}

/** A price at one moment, saved when it changed. */
export interface PricePoint {
  price: number;
  bidCount: number | null;
  recordedAt: number;
}

export type AlertType = 'ending_soon' | 'price' | 'outbid';

/** Something to tell the user. Kept only until it's shown. */
export interface Alert {
  id: string;
  type: AlertType;
  itemId: string;
  title: string;
  url: string;
  price: number;
  currency: string;
  endTime: number | null;
  /** Not worth showing after this. */
  relevantUntil: number;
}
