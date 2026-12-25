import { Timestamp } from 'firebase-admin/firestore';
import type { Item, ItemData, ItemHistory } from '@dvl/firebase/types';
import { ERROR_AFTER_FAILURES, HISTORY_RETENTION_DAYS, STALE_AFTER_FAILURES } from '../limits';
import { planAlerts, type NewAlert } from './alerts';
import { nextPollMs, reminderMs, retryMs } from './schedule';

const TRANSIENT_RETRY_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** What one listing lookup produced. */
export type PollResult =
  | { kind: 'ok'; data: ItemData }
  /** Removed or long ended: stop polling. */
  | { kind: 'not_found' }
  /** Seller is mid-revision; retry shortly, not counted as an error. */
  | { kind: 'transient' }
  /** `unreadable`: the site answered, but not in a form we understand. */
  | { kind: 'failed'; message: string; unreadable?: true };

export interface ItemWrite {
  patch: Partial<Item>;
  history: ItemHistory | null;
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

  // The page and the API serve different sizes of the same image, so only fill
  // a gap; otherwise every visit and poll would overwrite each other.
  if (stored.imageUrl === null && data.imageUrl !== null) patch.imageUrl = data.imageUrl;

  // Whole seconds, for the same reason (see captureDiff in the extension).
  const seconds = (ms: number | null | undefined) => (ms == null ? null : Math.floor(ms / 1000));
  if (seconds(stored.endTime?.toMillis()) !== seconds(data.endTimeMs)) {
    patch.endTime = data.endTimeMs === null ? null : Timestamp.fromMillis(data.endTimeMs);
  }
  return patch;
}

/** Decide everything one poll writes to one item. Pure: no I/O, no clock. */
export function planItemWrite(stored: Item, result: PollResult, nowMs: number): ItemWrite {
  const now = Timestamp.fromMillis(nowMs);
  const polled: Partial<Item> = { lastPolled: now };

  switch (result.kind) {
    case 'ok': {
      const { data } = result;
      const patch: Partial<Item> = {
        ...polled,
        lastReadAt: now,
        ...changedFields(stored, data),
      };
      const status = data.ended ? 'ended' : 'active';
      if (stored.status !== status) patch.status = status;
      if (stored.consecutiveErrorCount !== 0) patch.consecutiveErrorCount = 0;
      if (stored.lastError !== null) patch.lastError = null;
      patch.nextPollAt = data.ended
        ? null
        : Timestamp.fromMillis(
            nextPollMs(nowMs, data.endTimeMs, stored.notify?.minutesBefore ?? null),
          );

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
              recordedAt: now,
              expireAt: Timestamp.fromMillis(nowMs + HISTORY_RETENTION_DAYS * DAY_MS),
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
        patch: { ...polled, nextPollAt: Timestamp.fromMillis(nowMs + TRANSIENT_RETRY_MS) },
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
        nextPollAt: giveUp ? null : Timestamp.fromMillis(retryMs(nowMs, failures)),
      };
      if (giveUp) patch.status = 'error';
      else if (failures >= STALE_AFTER_FAILURES) patch.status = 'stale';
      return { patch, history: null, alerts: [] };
    }
  }
}

/**
 * For sites we never fetch from: only the clock moves. Sends the reminder and
 * ends the item on time, using what the last page visit saved.
 */
export function planClock(stored: Item, nowMs: number): ItemWrite {
  const endMs = stored.endTime?.toMillis() ?? null;
  if (endMs === null) return { patch: { nextPollAt: null }, history: null, alerts: [] };
  if (endMs <= nowMs) {
    return { patch: { status: 'ended', nextPollAt: null }, history: null, alerts: [] };
  }
  const { alerts, state } = planAlerts(stored, nowMs);
  const remindAt = reminderMs(endMs, stored.notify?.minutesBefore ?? null);
  const next = remindAt !== null && remindAt > nowMs ? remindAt : endMs;
  const patch: Partial<Item> = { nextPollAt: Timestamp.fromMillis(next) };
  if (state) patch.notificationState = state;
  return { patch, history: null, alerts };
}
