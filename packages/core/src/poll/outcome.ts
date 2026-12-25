import type { ItemData } from '@dvl/adapters';
import type { Item, PricePoint } from '../types';
import { ERROR_AFTER_FAILURES, STALE_AFTER_FAILURES } from '../limits';
import { planAlerts, type NewAlert } from './alerts';
import { nextPollMs, retryMs } from './schedule';

const TRANSIENT_RETRY_MS = 5 * 60_000;

/** What one listing lookup produced. */
export type PollResult =
  | { kind: 'ok'; data: ItemData }
  /** Removed or long ended: stop polling. */
  | { kind: 'not_found' }
  /** Seller is mid-revision; retry shortly, not counted as an error. */
  | { kind: 'transient' }
  /**
   * `unreadable`: the site answered, but not in a form we understand.
   * `noAnswer`: nothing came back, so the listing may not be at fault.
   */
  | { kind: 'failed'; message: string; unreadable?: true; noAnswer?: true };

export interface ItemWrite {
  patch: Partial<Item>;
  history: PricePoint | null;
  alerts: NewAlert[];
}

/** Listing fields that differ from what's stored. Never touches user config. */
function changedFields(stored: Item, data: ItemData): Partial<Item> {
  const patch: Partial<Item> = {};
  if (stored.title !== data.title) patch.title = data.title;
  if (stored.currency !== data.currency) patch.currency = data.currency;
  if (stored.currentPrice !== data.currentPrice) patch.currentPrice = data.currentPrice;
  if (stored.buyItNowPrice !== data.buyItNowPrice) patch.buyItNowPrice = data.buyItNowPrice;
  if (stored.bidCount !== data.bidCount) patch.bidCount = data.bidCount;
  if (stored.listingType !== data.listingType) patch.listingType = data.listingType;
  if (stored.imageUrl !== data.imageUrl) patch.imageUrl = data.imageUrl;

  // Whole seconds: the same moment can come back with different fractions.
  const seconds = (ms: number | null | undefined) => (ms == null ? null : Math.floor(ms / 1000));
  if (seconds(stored.endTime) !== seconds(data.endTimeMs)) {
    patch.endTime = data.endTimeMs;
  }
  return patch;
}

/** Decide everything one poll writes to one item. Pure: no I/O, no clock. */
export function planItemWrite(stored: Item, result: PollResult, nowMs: number): ItemWrite {
  const polled: Partial<Item> = { lastPolled: nowMs };

  switch (result.kind) {
    case 'ok': {
      const { data } = result;
      const patch: Partial<Item> = {
        ...polled,
        lastReadAt: nowMs,
        ...changedFields(stored, data),
      };
      const status = data.ended ? 'ended' : 'active';
      if (stored.status !== status) patch.status = status;
      if (stored.consecutiveErrorCount !== 0) patch.consecutiveErrorCount = 0;
      if (stored.lastError !== null) patch.lastError = null;
      patch.nextPollAt = data.ended
        ? null
        : nextPollMs(nowMs, data.endTimeMs, stored.notify.minutesBefore);

      const { alerts, state } = planAlerts({ ...stored, ...patch }, nowMs);
      if (state) patch.notificationState = state;

      // The first poll always records, so every item's history has a start.
      const record = stored.lastPolled === null || 'currentPrice' in patch || 'bidCount' in patch;
      return {
        patch,
        history: record
          ? {
              price: data.currentPrice,
              bidCount: data.bidCount,
              recordedAt: nowMs,
            }
          : null,
        alerts,
      };
    }

    case 'not_found': {
      // Sites drop ended listings after a while. If we never saw this one live,
      // it was a bad link instead.
      const seen = stored.title !== null;
      return {
        patch: {
          ...polled,
          status: seen ? 'ended' : 'error',
          lastError: seen ? null : 'listing not found',
          nextPollAt: null,
        },
        history: null,
        alerts: [],
      };
    }

    case 'transient':
      return {
        patch: { ...polled, nextPollAt: nowMs + TRANSIENT_RETRY_MS },
        history: null,
        alerts: [],
      };

    case 'failed': {
      const failures = stored.consecutiveErrorCount + 1;
      const giveUp = failures >= ERROR_AFTER_FAILURES;
      const patch: Partial<Item> = {
        ...polled,
        consecutiveErrorCount: failures,
        lastError: result.message.slice(0, 200),
        nextPollAt: giveUp ? null : retryMs(nowMs, failures),
      };
      if (giveUp) patch.status = 'error';
      else if (failures >= STALE_AFTER_FAILURES) patch.status = 'stale';
      return { patch, history: null, alerts: [] };
    }
  }
}
