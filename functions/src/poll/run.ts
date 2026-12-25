import {
  FieldValue,
  Timestamp,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { Item } from '@dvl/firebase/types';
import { ebayListingIdFromUrl } from '@dvl/adapters/ebay/identity';
import { EbayRunError, type EbayClient, type ListingResult } from '../ebay/client';
import { CIRCUIT_BREAKER, FETCH_WINDOW_SECONDS, RESERVED_CALLS } from '../limits';
import { parseResult, planItemWrite, type ItemWrite, type PollResult } from './outcome';
import { acquireLease, releaseLease, reserveCalls } from './state';

const HOUR_MS = 60 * 60_000;
const FETCH_CONCURRENCY = 5;
const WRITE_CONCURRENCY = 20;

export interface PollDeps {
  db: Firestore;
  ebay: EbayClient;
  now?: () => number;
}

export interface PollSummary {
  outcome: 'idle' | 'busy' | 'tripped' | 'over_budget' | 'ok' | 'failed';
  due: number;
  calls: number;
  written: number;
  /** Items changed or removed mid-run; their write was dropped. */
  conflicts: number;
  failure: string | null;
}

/** One eBay listing and every tracked item (across users) that points at it. */
interface Listing {
  legacyId: string;
  docs: QueryDocumentSnapshot[];
}

export async function runPoll({ db, ebay, now = Date.now }: PollDeps): Promise<PollSummary> {
  const summary: PollSummary = {
    outcome: 'idle',
    due: 0,
    calls: 0,
    written: 0,
    conflicts: 0,
    failure: null,
  };
  const startMs = now();
  const dueQuery = db
    .collectionGroup('items')
    .where('nextPollAt', '<=', Timestamp.fromMillis(startMs))
    .orderBy('nextPollAt');

  // Most minutes have nothing due; find that out for a single read.
  if ((await dueQuery.limit(1).get()).empty) return summary;

  const lease = await acquireLease(db, startMs);
  if (!lease.ok) return { ...summary, outcome: lease.reason };

  let failure: { reason: string; trip: boolean } | null = null;
  let extraCalls = 0;
  try {
    const due = (await dueQuery.limit(CIRCUIT_BREAKER.maxItemsPerRun).get()).docs;
    summary.due = due.length;

    const { listings, invalid } = groupByListing(due);
    const writes: [QueryDocumentSnapshot, ItemWrite][] = invalid.map((doc) => [doc, giveUp()]);

    // Down to the reserve: keep it for auctions about to close and push the
    // rest back an hour so they aren't re-read every minute.
    let wanted = listings;
    if (lease.callsLeft <= RESERVED_CALLS) {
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
    await reserveCalls(db, lease.id, batch.length);

    const fetched = await fetchAll(ebay, batch, now, startMs + FETCH_WINDOW_SECONDS * 1000);
    extraCalls = fetched.extraCalls;
    summary.calls = batch.length + extraCalls;
    const results = fetched.results.map(({ listing, raw, askedAt }) => ({
      listing,
      askedAt,
      result: parseResult(checkIdentity(listing, raw), askedAt),
    }));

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
      for (const doc of listing.docs) writes.push([doc, planSafely(doc, result, askedAt)]);
    }

    await inPool(writes, WRITE_CONCURRENCY, async ([doc, write]) => {
      try {
        if (await applyWrite(db, doc, write)) summary.written++;
        else summary.conflicts++;
      } catch (error) {
        // Finish the other writes; this item is still due next run.
        failure ??= { reason: `write failed: ${String(error)}`, trip: false };
      }
    });
  } catch (error) {
    failure = { reason: error instanceof Error ? error.message : String(error), trip: false };
  }

  await releaseLease(db, lease.id, now(), failure, extraCalls);
  return { ...summary, outcome: failure ? 'failed' : 'ok', failure: failure?.reason ?? null };
}

/**
 * Item docs are writable by their owner, so nothing in them is trusted: only
 * the numeric listing id is taken from the url. Otherwise one user's edited doc
 * could feed wrong data to everyone tracking the same listing.
 */
function groupByListing(docs: QueryDocumentSnapshot[]) {
  const byId = new Map<string, Listing>();
  const invalid: QueryDocumentSnapshot[] = [];
  for (const doc of docs) {
    const { site, url } = doc.data() as Partial<Item>;
    const legacyId = site === 'ebay' && typeof url === 'string' ? ebayListingIdFromUrl(url) : null;
    if (!legacyId || !/^users\/[^/]+\/items\/[^/]+$/.test(doc.ref.path)) {
      invalid.push(doc);
      continue;
    }
    const listing = byId.get(legacyId) ?? { legacyId, docs: [] };
    byId.set(legacyId, listing);
    listing.docs.push(doc);
  }
  return { listings: [...byId.values()], invalid };
}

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
async function fetchAll(ebay: EbayClient, listings: Listing[], now: () => number, stopAt: number) {
  // askedAt is when the request went out. Outcomes are judged by that time, not
  // by when they're saved: a laptop can sleep in between, and a price from
  // before the close must not be stored as the final one.
  const results: { listing: Listing; raw: ListingResult; askedAt: number }[] = [];
  let extraCalls = 0;
  let error: EbayRunError | null = null;
  await inPool(listings, FETCH_CONCURRENCY, async (listing) => {
    const askedAt = now();
    if (error || askedAt >= stopAt) return; // still due, so the next run picks it up
    try {
      const { result: raw, calls } = await ebay.getListing(listing.legacyId);
      results.push({ listing, raw, askedAt });
      extraCalls += calls - 1;
    } catch (e) {
      if (!(e instanceof EbayRunError)) throw e;
      error = e;
    }
  });
  return { results, extraCalls, error: error as EbayRunError | null };
}

function checkIdentity(listing: Listing, result: ListingResult): ListingResult {
  if (result.kind !== 'ok' || result.item.legacyItemId === listing.legacyId) return result;
  return { kind: 'failed', message: `got listing ${result.item.legacyItemId} instead` };
}

const giveUp = (): ItemWrite => ({
  patch: { status: 'error', lastError: 'not a trackable listing', nextPollAt: null },
  history: null,
  alerts: [],
});

/** A hand-edited doc can have fields of the wrong type; stop polling that one. */
function planSafely(doc: QueryDocumentSnapshot, result: PollResult, nowMs: number): ItemWrite {
  try {
    return planItemWrite(doc.data() as Item, result, nowMs);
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
