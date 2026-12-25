import type { Site } from '@dvl/adapters';
import { SITE_CHANGED_AFTER_LISTINGS, SITE_LIMITS, SITE_PAUSE } from './limits';

/** What we remember about a site between runs. Trouble on one never stops another. */
export interface SiteState {
  callDay: string;
  callsToday: number;
  lastCallAt: number;
  /** Failed runs in a row. */
  failures: number;
  lastFailure: string | null;
  pausedUntil: number;
  /** Listings we couldn't make sense of since the last one we could. */
  unreadable: string[];
  /** The user's keys were turned down, and nothing has worked since. */
  keysRefused: boolean;
}

export const NEW_SITE: SiteState = {
  callDay: '',
  callsToday: 0,
  lastCallAt: 0,
  failures: 0,
  lastFailure: null,
  pausedUntil: 0,
  unreadable: [],
  keysRefused: false,
};

/** eBay's quota resets at midnight Pacific. The other sites have none, so any day does. */
const quotaDay = (now: number) =>
  new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

export const callsLeft = (site: Site, state: SiteState, now: number): number =>
  SITE_LIMITS[site].dailyCalls - (state.callDay === quotaDay(now) ? state.callsToday : 0);

export function countCalls(state: SiteState, calls: number, now: number): SiteState {
  const callDay = quotaDay(now);
  const before = state.callDay === callDay ? state.callsToday : 0;
  return { ...state, callDay, callsToday: before + calls, lastCallAt: now };
}

/** How long to wait so requests stay gapMs apart, across runs too. */
export const waitBeforeCall = (site: Site, state: SiteState, now: number): number => {
  const { gapMs } = SITE_LIMITS[site];
  // Capped, in case the computer's clock was turned back.
  return Math.min(gapMs, Math.max(0, state.lastCallAt + gapMs - now));
};

export interface RunReport {
  /** Why the run as a whole failed, or null. */
  failure: string | null;
  /** Pause now instead of after several failed runs. */
  outage: boolean;
  badKeys: boolean;
  readAny: boolean;
  unreadable: string[];
}

export function afterRun(state: SiteState, report: RunReport, now: number): SiteState {
  const unreadable = report.readAny
    ? []
    : [...new Set([...state.unreadable, ...report.unreadable])].slice(
        0,
        SITE_CHANGED_AFTER_LISTINGS,
      );
  if (report.failure === null) {
    return { ...state, unreadable, failures: 0, pausedUntil: 0, keysRefused: false };
  }
  const failures = state.failures + 1;
  const pause = report.outage || failures >= SITE_PAUSE.consecutiveFailures;
  return {
    ...state,
    unreadable,
    // Losing the connection later doesn't make refused keys good again.
    keysRefused: report.badKeys || (state.keysRefused && !report.readAny),
    failures,
    lastFailure: report.failure.slice(0, 200),
    pausedUntil: pause ? now + SITE_PAUSE.seconds * 1000 : 0,
  };
}

/** The site's listings stopped making sense: its reader probably needs an update. */
export const siteSeemsChanged = (state: SiteState): boolean =>
  state.unreadable.length >= SITE_CHANGED_AFTER_LISTINGS;
