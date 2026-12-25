import type { Site } from '@dvl/adapters';

export const MAX_ITEMS = 200;

export const MIN_POLL_INTERVAL_SECONDS = 60;
export const MAX_POLL_INTERVAL_SECONDS = 6 * 60 * 60;

/** Time until the end -> how often to check. */
export const ADAPTIVE_POLL_SCHEDULE = [
  { endsWithinSeconds: 10 * 60, intervalSeconds: 60 },
  { endsWithinSeconds: 60 * 60, intervalSeconds: 2 * 60 },
  { endsWithinSeconds: 24 * 60 * 60, intervalSeconds: 15 * 60 },
  { endsWithinSeconds: Infinity, intervalSeconds: 6 * 60 * 60 },
] as const;

/** Failed checks in a row before an item shows as stale, then as error (checks stop). */
export const STALE_AFTER_FAILURES = 3;
export const ERROR_AFTER_FAILURES = 10;

export const HISTORY_RETENTION_DAYS = 90;

/** When to leave a whole site alone for a while. */
export const SITE_PAUSE = {
  /** After this many failed runs in a row... */
  consecutiveFailures: 5,
  /** ...or one run where more than this share of lookups failed... */
  errorRate: 0.5,
  /** ...out of at least this many (1 bad item of 1 isn't an outage). */
  minLookups: 10,
  seconds: 15 * 60,
} as const;

/**
 * Different listings that must be unreadable, with none read fine in between,
 * before we say the site changed. One alone may just be an odd listing.
 */
export const SITE_CHANGED_AFTER_LISTINGS = 2;

/**
 * Per site. eBay allows 5,000 calls a day per key; `reserved` is kept for
 * auctions in their last hour. gapMs is the pause after every request.
 */
export const SITE_LIMITS: Record<
  Site,
  { dailyCalls: number; reserved: number; concurrency: number; gapMs: number }
> = {
  ebay: { dailyCalls: 4_500, reserved: 500, concurrency: 5, gapMs: 0 },
  yahoo: { dailyCalls: 2_000, reserved: 300, concurrency: 1, gapMs: 5_000 },
  yahoo_flea: { dailyCalls: 1_000, reserved: 100, concurrency: 1, gapMs: 5_000 },
};
