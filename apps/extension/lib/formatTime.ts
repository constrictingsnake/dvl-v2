// Times for display. Stored times are epoch milliseconds; null = no end time.

/**
 * Human-readable time-until-close, e.g. "2d 3h left", "12m left", "Ended".
 * Terse by design (card label) — the largest 1-2 units, null for BIN / GTC.
 */
export function formatEndTime(endTime: number | null): string {
  const MINUTE = 60000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  if (endTime == null) {
    return '-';
  }

  const ms = endTime - Date.now();
  if (ms <= 0) {
    return 'Ended';
  } else if (ms < HOUR) {
    const minutesLeft = Math.floor(ms / MINUTE);
    return `${minutesLeft}m left`;
  } else if (ms < DAY) {
    const hoursLeft = Math.floor(ms / HOUR);
    const newMs = ms - hoursLeft * HOUR;
    const minutesLeft = Math.floor(newMs / MINUTE);
    return `${hoursLeft}h ${minutesLeft}m left`;
  } else {
    const daysLeft = Math.floor(ms / DAY);
    const newMs = ms - daysLeft * DAY;
    const hoursLeft = Math.floor(newMs / HOUR);
    return `${daysLeft}d ${hoursLeft}h left`;
  }
}

const ENDING_SOON_MS = 3 * 60 * 60 * 1000; // 3h — matches the brutalist card's pink-invert cutoff

/** True when an item ends within the next 3h (drives the ItemCard "ending soon" treatment). */
export function isEndingSoon(endTime: number | null): boolean {
  if (endTime == null) return false;
  const ms = endTime - Date.now();
  return ms > 0 && ms <= ENDING_SOON_MS;
}

/** Time since, in its largest unit: "just now", "5m ago", "3h ago", "2d ago". */
export function formatAgo(time: number, nowMs = Date.now()): string {
  const minutes = Math.floor((nowMs - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / (24 * 60))}d ago`;
}
