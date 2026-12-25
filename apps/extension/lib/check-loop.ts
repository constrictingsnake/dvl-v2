// The once-a-minute check. Chrome can stop the worker at any moment, so each
// result is saved as soon as it's in, and whatever wasn't reached is still due.
import {
  afterRun,
  callsLeft,
  countCalls,
  NEW_SITE,
  planItemWrite,
  RunError,
  SITE_LIMITS,
  SITE_PAUSE,
  siteSeemsChanged,
  waitBeforeCall,
  type Item,
  type ListingSource,
  type PollResult,
  type SiteState,
} from '@dvl/core';
import { listingFromUrl, type Site } from '@dvl/adapters';
import { announce, change, getDb, siteKey, watch } from './db';
import { dueItems, saveCheck } from './tracking';

const HOUR_MS = 60 * 60_000;
/** Start no new request after this, so a run is over before the next minute's. */
const RUN_MS = 45_000;

export interface CheckDeps {
  /** Sites with no source (eBay before its keys are set) are skipped. */
  sources: Partial<Record<Site, ListingSource>>;
  /** After every save, so alerts don't wait for a slow site. */
  onSaved?: () => Promise<unknown>;
  /** Called before every request: tells Chrome the worker is still busy. */
  keepAlive?: () => unknown;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export type RunOutcome = 'idle' | 'paused' | 'over budget' | 'ok' | 'failed';

/** Check every site's due items, side by side. */
export async function runChecks(deps: CheckDeps): Promise<Partial<Record<Site, RunOutcome>>> {
  const runs = (Object.keys(deps.sources) as Site[]).map(async (site) => {
    try {
      return [site, await checkSite(site, deps.sources[site]!, deps)] as const;
    } catch (e) {
      console.warn('[checks]', site, e);
      return [site, 'failed'] as const;
    }
  });
  return Object.fromEntries(await Promise.all(runs));
}

export const readSite = async (site: Site): Promise<SiteState> => ({
  ...NEW_SITE,
  ...((await (await getDb()).get('values', siteKey(site))) as Partial<SiteState> | undefined),
});

const updateSite = (site: Site, update: (state: SiteState) => SiteState) =>
  change(['values'], async (tx) => {
    const values = tx.objectStore('values');
    const saved = (await values.get(siteKey(site))) as Partial<SiteState> | undefined;
    await values.put(update({ ...NEW_SITE, ...saved }), siteKey(site));
  });

export interface SiteTrouble {
  site: Site;
  kind: 'changed' | 'keys refused';
}

/** Trouble with a whole site that the user should know about. */
export async function readTroubles(): Promise<SiteTrouble[]> {
  const sites = Object.keys(SITE_LIMITS) as Site[];
  const found = await Promise.all(
    sites.map(async (site): Promise<SiteTrouble[]> => {
      const state = await readSite(site);
      if (state.keysRefused) return [{ site, kind: 'keys refused' }];
      return siteSeemsChanged(state) ? [{ site, kind: 'changed' }] : [];
    }),
  );
  return found.flat();
}

export const subscribeToTroubles = (onChange: (troubles: SiteTrouble[]) => void) =>
  watch('sites', readTroubles, onChange);

/** Sort key: when the listing closes. New items count as "within the hour". */
const urgency = (item: Item, now: number) =>
  item.endTime ?? (item.status === 'pending' ? now + HOUR_MS : Infinity);

async function checkSite(
  site: Site,
  source: ListingSource,
  { onSaved, keepAlive, now = Date.now, sleep = wait }: CheckDeps,
): Promise<RunOutcome> {
  const start = now();
  let queue = await dueItems(site, start);
  if (queue.length === 0) return 'idle';
  const state = await readSite(site);
  if (state.pausedUntil > start) return 'paused';
  const left = callsLeft(site, state, start);
  if (left <= 0) return 'over budget';

  // Nearly out of calls: keep the rest for auctions about to close.
  if (left <= SITE_LIMITS[site].reserved) {
    const soon = (item: Item) => urgency(item, start) <= start + HOUR_MS;
    for (const item of queue.filter((i) => !soon(i))) {
      await saveCheck(item.id, () => postpone(start + HOUR_MS));
    }
    queue = queue.filter(soon);
  }
  queue.sort((a, b) => urgency(a, start) - urgency(b, start));
  queue = queue.slice(0, left);

  const save = async (item: Item, result: PollResult, askedAt: number) => {
    // Judged by when we asked, not by now: a laptop can sleep in between, and a
    // price from before the close must not be stored as the final one.
    await saveCheck(item.id, (current) => planItemWrite(current, result, askedAt));
    await onSaved?.();
  };

  let failure: string | null = null;
  let lookups = 0;
  let readAny = false;
  let badKeys = false;
  const failed: { item: Item; result: PollResult & { kind: 'failed' }; askedAt: number }[] = [];

  const work = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      if (failure !== null) return;
      const pause = waitBeforeCall(site, await readSite(site), now());
      if (pause > 0) await sleep(pause);
      const askedAt = now();
      if (askedAt >= start + RUN_MS) return;
      void keepAlive?.();
      // Counted before asking, so being stopped can't lose track of a call.
      await updateSite(site, (s) => countCalls(s, 1, askedAt));
      try {
        const { result, calls } = await lookUp(source, site, item, askedAt);
        lookups++;
        if (calls > 1) await updateSite(site, (s) => countCalls(s, calls - 1, askedAt));
        if (result.kind === 'failed') failed.push({ item, result, askedAt });
        else {
          readAny ||= result.kind === 'ok';
          await save(item, result, askedAt);
        }
      } catch (e) {
        // Refused, or the database failed: either way, going on won't help.
        badKeys ||= e instanceof RunError && e.badKeys;
        failure ??= e instanceof Error ? e.message : String(e);
      }
    }
  };
  await Promise.all(Array.from({ length: SITE_LIMITS[site].concurrency }, work));

  // When the whole site (or our connection) is down, the listings aren't at fault.
  const outage = lookups >= SITE_PAUSE.minLookups && failed.length / lookups > SITE_PAUSE.errorRate;
  const noAnswer = failed.length > 0 && failed.length === lookups && failed.every(isNoAnswer);
  if (outage) failure ??= `${failed.length} of ${lookups} lookups failed`;
  else if (noAnswer) failure ??= failed[0].result.message;
  else for (const { item, result, askedAt } of failed) await save(item, result, askedAt);

  const unreadable = failed.filter((f) => f.result.unreadable).map((f) => f.item.id);
  await updateSite(site, (s) =>
    afterRun(s, { failure, outage, badKeys, readAny, unreadable }, now()),
  );
  announce('sites');
  return failure === null ? 'ok' : 'failed';
}

const isNoAnswer = (f: { result: { noAnswer?: true } }) => f.result.noAnswer === true;

/** Ask about one item, refusing an answer about a different listing. */
async function lookUp(source: ListingSource, site: Site, item: Item, askedAt: number) {
  const ref = listingFromUrl(item.url);
  if (ref?.site !== site) {
    const wrong: PollResult = { kind: 'failed', message: 'not a trackable listing' };
    return { result: wrong, calls: 0 };
  }
  let answer: Awaited<ReturnType<ListingSource['getListing']>>;
  try {
    answer = await source.getListing(ref.id, askedAt);
  } catch (e) {
    if (e instanceof RunError) throw e;
    const broken: PollResult = { kind: 'failed', message: String(e) }; // our bug, this item only
    return { result: broken, calls: 1 };
  }
  const { result, calls } = answer;
  if (result.kind === 'ok') {
    const got = listingFromUrl(result.data.url);
    if (got?.site !== site || got.id !== ref.id) {
      const wrong: PollResult = { kind: 'failed', message: `got listing ${got?.id} instead` };
      return { result: wrong, calls };
    }
  }
  return { result, calls };
}

const postpone = (nextPollAt: number) => ({ patch: { nextPollAt }, history: null, alerts: [] });
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One run at a time. Asking during a run gets one more right after it, so a
 * listing added meanwhile doesn't wait a minute.
 */
export function oneAtATime(run: () => Promise<unknown>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    again = true;
    running ??= (async () => {
      try {
        while (again) {
          again = false;
          await run();
        }
      } finally {
        running = null;
      }
    })();
    return running;
  };
}
