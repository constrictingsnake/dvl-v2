import {
  FieldValue,
  Timestamp,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { Item, Site } from '@dvl/firebase/types';
import { listingFromUrl } from '@dvl/adapters/sites';
import { CIRCUIT_BREAKER, FETCH_WINDOW_SECONDS, SITE_LIMITS, type PolledSite } from '../limits';
import { planClock, planItemWrite, type ItemWrite, type PollResult } from './outcome';
import { RunError, type ListingSource } from './source';
import { acquireLease, releaseLease, reserveCalls, type Readability } from './state';

const HOUR_MS = 60 * 60_000;
const WRITE_CONCURRENCY = 20;

export type Sources = Partial<Record<PolledSite, ListingSource>>;

/** Sites we never fetch from; their items only get reminders and an end. */
const VISIT_ONLY = ['govdeals'] as const satisfies Site[];

export interface PollDeps {
  db: Firestore;
  sources: Sources;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface PollSummary {
  outcome: 'idle' | 'busy' | 'tripped' | 'over_budget' | 'ok' | 'failed';
  due: number;
  calls: number;
  written: number;
  /** Items changed or removed mid-run; their write was dropped. */
  conflicts: number;
  failure: string | null;
  /** The site's listings stopped making sense: its adapter probably needs fixing. */
  siteChanged?: true;
}

const newSummary = (): PollSummary => ({
  outcome: 'idle',
  due: 0,
  calls: 0,
  written: 0,
  conflicts: 0,
  failure: null,
});

/** One listing and every tracked item (across users) that points at it. */
interface Listing {
  id: string;
  docs: QueryDocumentSnapshot[];
}

/**
 * Check every site once, side by side. Sites share nothing, so one being slow,
 * blocked or broken leaves the rest alone.
 */
export async function runPoll(deps: PollDeps): Promise<Partial<Record<Site, PollSummary>>> {
  const polled = Object.keys(deps.sources) as PolledSite[];
  const guard = async (run: Promise<PollSummary>) =>
    run.catch((e): PollSummary => ({ ...newSummary(), outcome: 'failed', failure: String(e) }));
  const entries = await Promise.all([
    ...polled.map(async (site) => [site, await guard(pollSite(site, deps))] as const),
    ...VISIT_ONLY.map(async (site) => [site, await guard(runClock(site, deps))] as const),
  ]);
  return Object.fromEntries(entries);
}

const dueItems = (db: Firestore, site: Site, nowMs: number) =>
  db
    .collectionGroup('items')
    .where('site', '==', site)
    .where('nextPollAt', '<=', Timestamp.fromMillis(nowMs))
    .orderBy('nextPollAt');

async function runClock(site: Site, { db, now = Date.now }: PollDeps): Promise<PollSummary> {
  const nowMs = now();
  const { docs } = await dueItems(db, site, nowMs).limit(CIRCUIT_BREAKER.maxItemsPerRun).get();
  if (docs.length === 0) return newSummary();
  const summary: PollSummary = { ...newSummary(), outcome: 'ok', due: docs.length };
  const failure = await writeAll(
    db,
    docs.map((doc) => [doc, planSafely(doc, (item) => planClock(item, nowMs))]),
    summary,
  );
  return failure ? { ...summary, outcome: 'failed', failure } : summary;
}

async function pollSite(
  site: PolledSite,
  { db, sources, now = Date.now, sleep = wait }: PollDeps,
): Promise<PollSummary> {
  const summary = newSummary();
  const limits = SITE_LIMITS[site];
  const startMs = now();
  const dueQuery = dueItems(db, site, startMs);

  // Most minutes have nothing due; find that out for a single read.
  if ((await dueQuery.limit(1).get()).empty) return summary;

  const lease = await acquireLease(db, site, startMs);
  if (!lease.ok) return { ...summary, outcome: lease.reason };

  let failure: { reason: string; trip: boolean } | null = null;
  let extraCalls = 0;
  const readability: Readability = { readAny: false, unreadable: [] };
  try {
    const due = (await dueQuery.limit(CIRCUIT_BREAKER.maxItemsPerRun).get()).docs;
    summary.due = due.length;

    const { listings, invalid } = groupByListing(site, due);
    const writes: [QueryDocumentSnapshot, ItemWrite][] = invalid.map((doc) => [doc, giveUp()]);

    // Down to the reserve: keep it for auctions about to close and push the
    // rest back an hour so they aren't re-read every minute.
    let wanted = listings;
    if (lease.callsLeft <= limits.reserved) {
      wanted = listings.filter((l) => urgency(l, startMs) <= startMs + HOUR_MS);
      const later = { nextPollAt: Timestamp.fromMillis(startMs + HOUR_MS) };
      for (const listing of listings) {
        if (wanted.includes(listing)) continue;
        for (const doc of listing.docs)
          writes.push([doc, { patch: later, history: null, alerts: [] }]);
      }
    }
    wanted.sort((a, b) => urgency(a, startMs) - urgency(b, startMs));

    // One call each; listings with options turn out to need a second, which is
    // added when the lease is released.
    const batch = wanted.slice(0, lease.callsLeft);
    await reserveCalls(db, site, lease.id, batch.length);

    const fetched = await fetchAll(batch, {
      source: sources[site]!,
      ...limits,
      now,
      sleep,
      stopAt: startMs + FETCH_WINDOW_SECONDS * 1000,
    });
    extraCalls = fetched.extraCalls;
    summary.calls = fetched.results.length + extraCalls;
    const results = fetched.results.map(({ listing, result, askedAt }) => ({
      listing,
      askedAt,
      result: checkIdentity(site, listing, result),
    }));

    for (const { listing, result } of results) {
      if (result.kind === 'ok') readability.readAny = true;
      else if (result.kind === 'failed' && result.unreadable) {
        readability.unreadable.push(listing.id);
      }
    }

    const failures = results.filter(({ result }) => result.kind === 'failed').length;
    const outage =
      results.length >= CIRCUIT_BREAKER.minLookupsForErrorRate &&
      failures / results.length > CIRCUIT_BREAKER.errorRateThreshold;
    if (fetched.error) failure = { reason: fetched.error.message, trip: false };
    else if (outage) {
      failure = { reason: `${failures} of ${results.length} lookups failed`, trip: true };
    }

    for (const { listing, result, askedAt } of results) {
      // In an outage the listings aren't at fault, so don't count it against them.
      if (outage && result.kind === 'failed') continue;
      for (const doc of listing.docs)
        writes.push([doc, planSafely(doc, (item) => planItemWrite(item, result, askedAt))]);
    }

    const writeFailure = await writeAll(db, writes, summary);
    if (writeFailure) failure ??= { reason: writeFailure, trip: false };
  } catch (error) {
    failure = { reason: error instanceof Error ? error.message : String(error), trip: false };
  }

  const endMs = now();
  if (await releaseLease(db, site, lease.id, endMs, failure, extraCalls, readability)) {
    summary.siteChanged = true;
  }
  return { ...summary, outcome: failure ? 'failed' : 'ok', failure: failure?.reason ?? null };
}

/** Save every write, counting them in `summary`. Returns the first failure, if any. */
async function writeAll(
  db: Firestore,
  writes: [QueryDocumentSnapshot, ItemWrite][],
  summary: PollSummary,
): Promise<string | null> {
  let failure: string | null = null;
  await inPool(writes, WRITE_CONCURRENCY, async ([doc, write]) => {
    try {
      if (await applyWrite(db, doc, write)) summary.written++;
      else summary.conflicts++;
    } catch (error) {
      // Finish the other writes; this item is still due next run.
      failure ??= `write failed: ${String(error)}`;
    }
  });
  return failure;
}

/**
 * Item docs are writable by their owner, so nothing in them is trusted: only
 * the listing id is taken from the url. Otherwise one user's edited doc
 * could feed wrong data to everyone tracking the same listing.
 */
function groupByListing(site: Site, docs: QueryDocumentSnapshot[]) {
  const byId = new Map<string, Listing>();
  const invalid: QueryDocumentSnapshot[] = [];
  for (const doc of docs) {
    const { url } = doc.data() as Partial<Item>;
    const ref = typeof url === 'string' ? listingFromUrl(url) : null;
    if (ref?.site !== site || !isItemPath(doc)) {
      invalid.push(doc);
      continue;
    }
    const listing = byId.get(ref.id) ?? { id: ref.id, docs: [] };
    byId.set(ref.id, listing);
    listing.docs.push(doc);
  }
  return { listings: [...byId.values()], invalid };
}

const isItemPath = (doc: QueryDocumentSnapshot) =>
  /^users\/[^/]+\/items\/[^/]+$/.test(doc.ref.path);

/** Sort key: when the listing closes. Never-hydrated items rank as "within the hour". */
function urgency(listing: Listing, nowMs: number): number {
  return Math.min(
    ...listing.docs.map((doc) => {
      const endTime = doc.get('endTime') as unknown;
      if (endTime instanceof Timestamp) return endTime.toMillis();
      return doc.get('status') === 'pending' ? nowMs + HOUR_MS : Infinity;
    }),
  );
}

/** Look listings up. Stops early, keeping results so far, on a run-level error. */
async function fetchAll(
  listings: Listing[],
  options: {
    source: ListingSource;
    concurrency: number;
    gapMs: number;
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    stopAt: number;
  },
) {
  const { source, concurrency, gapMs, now, sleep, stopAt } = options;
  // askedAt is when the request went out. Outcomes are judged by that time, not
  // by when they're saved: a laptop can sleep in between, and a price from
  // before the close must not be stored as the final one.
  const results: { listing: Listing; result: PollResult; askedAt: number }[] = [];
  let extraCalls = 0;
  let error: RunError | null = null;
  await inPool(listings, concurrency, async (listing) => {
    const askedAt = now();
    if (error || askedAt >= stopAt) return; // still due, so the next run picks it up
    try {
      const { result, calls } = await source.getListing(listing.id, askedAt);
      results.push({ listing, result, askedAt });
      extraCalls += calls - 1;
    } catch (e) {
      if (!(e instanceof RunError)) throw e;
      error = e;
    }
    // Also after the last one: the lease is still held, so this keeps the gap
    // between this run and the next.
    if (gapMs > 0) await sleep(gapMs);
  });
  return { results, extraCalls, error: error as RunError | null };
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function checkIdentity(site: Site, listing: Listing, result: PollResult): PollResult {
  if (result.kind !== 'ok') return result;
  const got = listingFromUrl(result.data.url);
  if (got?.site === site && got.id === listing.id) return result;
  return { kind: 'failed', message: `got listing ${got?.id} instead` };
}

const giveUp = (): ItemWrite => ({
  patch: { status: 'error', lastError: 'not a trackable listing', nextPollAt: null },
  history: null,
  alerts: [],
});

/** A hand-edited doc can have fields of the wrong type; stop polling that one. */
function planSafely(doc: QueryDocumentSnapshot, plan: (item: Item) => ItemWrite): ItemWrite {
  if (!isItemPath(doc)) return giveUp();
  try {
    return plan(doc.data() as Item);
  } catch {
    return giveUp();
  }
}

/**
 * Write one item, its history and its alerts together, only if the doc is untouched since
 * we read it. Returns false if a capture, edit or removal got there first; the
 * item (if it still exists) stays due and is retried next run. All-or-nothing is
 * also what keeps an alert from being sent twice or lost.
 */
async function applyWrite(
  db: Firestore,
  doc: QueryDocumentSnapshot,
  { patch, history, alerts }: ItemWrite,
): Promise<boolean> {
  const batch = db.batch();
  batch.update(doc.ref, { ...patch }, { lastUpdateTime: doc.updateTime });
  if (history) batch.create(doc.ref.collection('history').doc(), history);
  for (const alert of alerts) {
    // users/{uid}/items/{itemId} -> users/{uid}/alerts
    batch.create(doc.ref.parent.parent!.collection('alerts').doc(), {
      ...alert,
      itemId: doc.id,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return true;
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code === 5 || code === 9) return false; // NOT_FOUND / FAILED_PRECONDITION
    throw error;
  }
}

async function inPool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  const queue = items.values();
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (const item of queue) await work(item);
    }),
  );
}
