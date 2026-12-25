import {
  ADAPTIVE_POLL_SCHEDULE,
  MAX_POLL_INTERVAL_SECONDS,
  MIN_POLL_INTERVAL_SECONDS,
} from '../limits';

const MIN_MS = MIN_POLL_INTERVAL_SECONDS * 1000;
const MAX_MS = MAX_POLL_INTERVAL_SECONDS * 1000;
const MAX_RETRY_MS = 60 * 60_000;
/** Wait this long after close so the final poll sees the settled price. */
const AFTER_CLOSE_MS = 30_000;

/**
 * How far before the requested time an ending-soon alert may go out. Polling
 * this much early absorbs the up-to-a-minute wait for the next run.
 */
export const REMINDER_LEAD_MS = 60_000;

/**
 * When to next poll a healthy item. endMs null = no end time (BIN). With a
 * reminder set, never sleeps past the moment it's due.
 */
export function nextPollMs(
  nowMs: number,
  endMs: number | null,
  reminderMinutes: number | null = null,
): number {
  if (endMs === null) return nowMs + MAX_MS;
  const next = nextByInterval(nowMs, endMs);
  const reminderAt = reminderMs(endMs, reminderMinutes);
  if (reminderAt === null || reminderAt <= nowMs || reminderAt >= next) return next;
  return Math.max(reminderAt, nowMs + MIN_MS);
}

/** When the ending-soon alert is due, or null with no reminder set. */
export const reminderMs = (endMs: number, reminderMinutes: number | null): number | null =>
  reminderMinutes ? endMs - reminderMinutes * 60_000 - REMINDER_LEAD_MS : null;

function nextByInterval(nowMs: number, endMs: number): number {
  const remainingSeconds = (endMs - nowMs) / 1000;
  const tier = ADAPTIVE_POLL_SCHEDULE.find((t) => remainingSeconds < t.endsWithinSeconds);
  const interval = Math.min(Math.max((tier?.intervalSeconds ?? 0) * 1000, MIN_MS), MAX_MS);
  // If the close comes first, poll once just after it instead (for the final
  // price), without ever polling faster than the floor.
  if (nowMs + interval < endMs) return nowMs + interval;
  return Math.max(endMs + AFTER_CLOSE_MS, nowMs + MIN_MS);
}

/** Retry time after `failures` failures in a row: 1, 2, 4 … minutes, up to 1 h. */
export function retryMs(nowMs: number, failures: number): number {
  return nowMs + Math.min(MIN_MS * 2 ** (failures - 1), MAX_RETRY_MS);
}
