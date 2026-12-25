import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@dvl/firebase/types';
import type { EbayApiItem } from '@dvl/adapters/ebay/normalizeApi';
import { ebaySource, EbayRunError, type EbayClient, type ListingResult } from '../src/ebay/client';
import { CIRCUIT_BREAKER, DAILY_CALL_BUDGET, RUN_LEASE_SECONDS } from '../src/limits';
import { runPoll } from '../src/poll/run';
import { RunError, type ListingSource } from '../src/poll/source';
import { stateRef } from '../src/poll/state';
import { emulatorDb } from './emulator';
import { HOUR, item, listing, MINUTE, NOW, pending, ts } from './fixtures';

const { db, clear, close } = emulatorDb('demo-fn-run');
beforeEach(clear);
afterAll(close);

const ID = '100000000001';
const legacy = (n: number) => String(100000000000 + n);
const url = (id: string) => `https://www.ebay.com/itm/${id}`;
const ref = (id = ID, uid = 'alice') => db.doc(`users/${uid}/items/ebay-${id}`);
const read = async (r = ref()) => (await r.get()).data() as Item;
const history = async (r = ref()) =>
  (await r.collection('history').get()).docs.map((d) => d.data());
const state = async () => (await stateRef(db, 'ebay').get()).data();

const live = (id: string, price = '10.00'): EbayApiItem => ({
  itemId: `v1|${id}|0`,
  legacyItemId: id,
  title: 'Boots',
  currentBidPrice: { value: price, currency: 'USD' },
  bidCount: 1,
  itemEndDate: new Date(NOW + 48 * HOUR).toISOString(),
  buyingOptions: ['AUCTION'],
});

/** Fake eBay; `answer` decides each listing's result by legacy id. */
function fakeEbay(
  answer: (id: string) => ListingResult | Promise<ListingResult> = (id) => ({
    kind: 'ok',
    item: live(id, '15.00'),
  }),
) {
  const getListing = vi.fn(async (id: string) => ({ result: await answer(id), calls: 1 }));
  return { getListing } satisfies EbayClient;
}
const poll = async (ebay: EbayClient, now: () => number) =>
  (await runPoll({ db, sources: { ebay: ebaySource(ebay) }, now })).ebay!;
const run = (ebay: EbayClient, at = NOW) => poll(ebay, () => at);

/** n due items for alice, each a different listing. */
async function seed(n: number, overrides: Partial<Item> = {}) {
  const batch = db.batch();
  for (let i = 1; i <= n; i++) {
    const id = legacy(i);
    batch.set(ref(id), item({ url: url(id), ...overrides }));
  }
  await batch.commit();
}

describe('selection', () => {
  it('polls due items only', async () => {
    await ref(legacy(1)).set(item());
    await ref(legacy(2)).set(item({ url: url(legacy(2)), nextPollAt: ts(NOW + 1) }));
    await ref(legacy(3)).set(item({ url: url(legacy(3)), status: 'ended', nextPollAt: null }));
    expect(await run(fakeEbay())).toMatchObject({ outcome: 'ok', due: 1, written: 1 });
    expect((await read()).currentPrice).toBe(1500);
    expect((await read(ref(legacy(2)))).currentPrice).toBe(1000);
  });

  it('does nothing, not even a state write, when nothing is due', async () => {
    expect((await run(fakeEbay())).outcome).toBe('idle');
    expect(await state()).toBeUndefined();
  });

  it('hydrates pending items alongside known ones', async () => {
    await seed(3);
    await ref(legacy(50)).set(pending({ url: url(legacy(50)) }));
    expect(await run(fakeEbay())).toMatchObject({ calls: 4, written: 4 });
    expect(await read(ref(legacy(50)))).toMatchObject({ status: 'active', title: 'Boots' });
  });

  it('fetches a listing once for everyone tracking it', async () => {
    await ref().set(item());
    await ref(ID, 'bob').set(item());
    const ebay = fakeEbay();
    expect(await run(ebay)).toMatchObject({ calls: 1, written: 2 });
    expect(ebay.getListing).toHaveBeenCalledExactlyOnceWith(ID);
  });

  it('recovers an item that failed before', async () => {
    await ref().set(item({ consecutiveErrorCount: 1 }));
    await run(fakeEbay());
    expect((await read()).consecutiveErrorCount).toBe(0);
  });
});

describe('writes', () => {
  it('a second unchanged poll adds no history', async () => {
    await ref().set(item());
    await run(fakeEbay());
    await run(fakeEbay(), NOW + 7 * HOUR);
    expect(await history()).toHaveLength(1);
    expect((await read()).lastPolled).toEqual(ts(NOW + 7 * HOUR));
  });

  it('two overlapping runs fetch and record once', async () => {
    await ref().set(item());
    const ebay = fakeEbay();
    const outcomes = await Promise.all([run(ebay), run(ebay)]);
    expect(outcomes.filter((s) => s.written === 1)).toHaveLength(1);
    expect(ebay.getListing).toHaveBeenCalledOnce();
    expect(await history()).toHaveLength(1);
  });

  it('does not call a pre-close price final when the machine slept before saving', async () => {
    const end = NOW + MINUTE;
    await ref().set(item({ endTime: ts(end) }));
    let clock = NOW;
    const ebay = fakeEbay((id) => {
      clock = NOW + HOUR; // asleep past the close
      return {
        kind: 'ok',
        item: { ...live(id, '15.00'), itemEndDate: new Date(end).toISOString() },
      };
    });
    await poll(ebay, () => clock);
    const saved = await read();
    expect(saved.status).toBe('active');
    expect(saved.nextPollAt!.toMillis()).toBeLessThan(clock); // still due: gets the real final price
  });

  it('does not recreate an item removed mid-run', async () => {
    await ref().set(item());
    const ebay = fakeEbay(async (id) => {
      await ref().delete();
      return { kind: 'ok', item: live(id, '15.00') };
    });
    expect(await run(ebay)).toMatchObject({ outcome: 'ok', written: 0, conflicts: 1 });
    expect((await ref().get()).exists).toBe(false);
    expect(await history()).toHaveLength(0);
  });

  it('does not overwrite a capture that lands mid-run, and retries after', async () => {
    await ref().set(item());
    const ebay = fakeEbay(async (id) => {
      await ref().update({ currentPrice: 2000 });
      return { kind: 'ok', item: live(id, '15.00') };
    });
    expect((await run(ebay)).conflicts).toBe(1);
    expect((await read()).currentPrice).toBe(2000);
    expect(await history()).toHaveLength(0);
    expect(await run(fakeEbay(), NOW + MINUTE)).toMatchObject({ due: 1, written: 1 });
  });
});

describe('alerts', () => {
  const alerts = async (uid = 'alice') =>
    (await db.collection(`users/${uid}/alerts`).get()).docs.map((d) => d.data());
  const watching = () =>
    item({ notify: { ...item().notify, priceThreshold: 1200, priceThresholdDirection: 'above' } });

  it('writes one alert, to the right user, however often it polls', async () => {
    await ref().set(watching());
    await ref(ID, 'bob').set(item());
    await run(fakeEbay());
    await run(fakeEbay(), NOW + 7 * HOUR);
    expect(await alerts('bob')).toEqual([]);
    expect(await alerts()).toEqual([
      {
        type: 'price',
        itemId: `ebay-${ID}`,
        title: 'Boots',
        url: url(ID),
        price: 1500,
        currency: 'USD',
        endTime: ts(NOW + 48 * HOUR),
        relevantUntil: ts(NOW + 48 * HOUR),
        createdAt: expect.anything(),
      },
    ]);
  });

  it('overlapping runs send once', async () => {
    await ref().set(watching());
    const ebay = fakeEbay();
    await Promise.all([run(ebay), run(ebay)]);
    expect(await alerts()).toHaveLength(1);
  });

  it('an edit mid-run holds the alert back until the retry', async () => {
    await ref().set(watching());
    await run(
      fakeEbay(async (id) => {
        await ref().update({ group: 'x' });
        return { kind: 'ok', item: live(id, '15.00') };
      }),
    );
    expect(await alerts()).toEqual([]);
    await run(fakeEbay(), NOW + MINUTE);
    expect(await alerts()).toHaveLength(1);
  });
});

describe('untrusted item docs', () => {
  it('rejects an answer about a different listing', async () => {
    await ref().set(item());
    await run(fakeEbay(() => ({ kind: 'ok', item: live(legacy(9), '1.00') })));
    expect(await read()).toMatchObject({ currentPrice: 1000, consecutiveErrorCount: 1 });
  });

  it('parks malformed docs without disturbing the rest', async () => {
    await seed(1);
    await ref('bad-url').set(item({ url: 'https://example.com' }));
    await ref(legacy(2)).set({ ...item({ url: url(legacy(2)) }), endTime: 'tomorrow' });
    await db.doc('users/eve/x/y/items/z').set(item());
    expect(await run(fakeEbay())).toMatchObject({ outcome: 'ok', written: 4 });
    for (const r of [ref('bad-url'), ref(legacy(2)), db.doc('users/eve/x/y/items/z')]) {
      expect(await read(r)).toMatchObject({ status: 'error', nextPollAt: null });
    }
    expect((await read()).currentPrice).toBe(1500);
  });
});

describe('limits', () => {
  it('an outage trips the breaker, blames no item, then recovers after cooldown', async () => {
    await seed(12);
    const down = fakeEbay(() => ({ kind: 'failed', message: 'HTTP 500' }));
    expect((await run(down)).outcome).toBe('failed');
    expect(await read()).toMatchObject({ consecutiveErrorCount: 0, status: 'active' });

    const ebay = fakeEbay();
    expect((await run(ebay, NOW + MINUTE)).outcome).toBe('tripped');
    expect(ebay.getListing).not.toHaveBeenCalled();

    const later = NOW + CIRCUIT_BREAKER.cooldownSeconds * 1000;
    expect(await run(ebay, later)).toMatchObject({ outcome: 'ok', written: 12 });
    expect(await state()).toMatchObject({ consecutiveFailures: 0, trippedUntil: null });
  });

  it('a few bad items are not an outage', async () => {
    await seed(2);
    await run(fakeEbay(() => ({ kind: 'failed', message: 'nope' })));
    expect(await read()).toMatchObject({ consecutiveErrorCount: 1, lastError: 'nope' });
    expect((await state())?.trippedUntil).toBeNull();
  });

  it('missing listings are not an outage either', async () => {
    await seed(12);
    expect((await run(fakeEbay(() => ({ kind: 'not_found' })))).outcome).toBe('ok');
    expect(await read()).toMatchObject({ status: 'ended', nextPollAt: null });
  });

  it('trips after repeated credential or quota refusals, leaving items alone', async () => {
    await ref().set(item());
    const refused = fakeEbay(() => Promise.reject(new EbayRunError('HTTP 429')));
    const runs = CIRCUIT_BREAKER.consecutiveFailureThreshold;
    for (let i = 0; i < runs; i++) {
      expect((await run(refused, NOW + i * MINUTE)).outcome).toBe('failed');
    }
    expect((await run(refused, NOW + runs * MINUTE)).outcome).toBe('tripped');
    expect((await read()).consecutiveErrorCount).toBe(0);
  });

  it('a crashed run blocks others until its lease expires, then counts as a failure', async () => {
    await ref().set(item());
    await stateRef(db, 'ebay').set({
      leaseId: 'dead',
      leaseUntil: ts(NOW + RUN_LEASE_SECONDS * 1000),
      consecutiveFailures: CIRCUIT_BREAKER.consecutiveFailureThreshold - 1,
    });
    expect((await run(fakeEbay())).outcome).toBe('busy');
    const after = NOW + RUN_LEASE_SECONDS * 1000;
    expect((await run(fakeEbay(), after)).outcome).toBe('tripped');
  });

  it('stops at the daily budget and starts again the next day', async () => {
    await ref().set(item());
    await run(fakeEbay());
    await stateRef(db, 'ebay').update({ callsToday: DAILY_CALL_BUDGET });
    const ebay = fakeEbay();
    expect((await run(ebay, NOW + 7 * HOUR)).outcome).toBe('over_budget');
    expect(ebay.getListing).not.toHaveBeenCalled();
    expect((await run(ebay, NOW + 24 * HOUR)).outcome).toBe('ok');
    expect((await state())?.callsToday).toBe(1);
  });

  it('counts the second call a listing with options needs', async () => {
    await ref().set(item());
    const ebay: EbayClient = {
      getListing: async (id) => ({ result: { kind: 'ok', item: live(id) }, calls: 2 }),
    };
    expect((await run(ebay)).calls).toBe(2);
    expect((await state())?.callsToday).toBe(2);
  });

  it('keeps the last calls for auctions about to close', async () => {
    await ref(legacy(1)).set(item());
    await ref(legacy(2)).set(item({ url: url(legacy(2)), endTime: ts(NOW + 5 * MINUTE) }));
    await run(fakeEbay(), NOW - 2 * HOUR); // nothing due yet: no state written
    await stateRef(db, 'ebay').set({ callDay: '2027-01-10', callsToday: DAILY_CALL_BUDGET - 1 });
    const ebay = fakeEbay();
    expect(await run(ebay)).toMatchObject({ calls: 1 });
    expect(ebay.getListing).toHaveBeenCalledExactlyOnceWith(legacy(2));
    expect(await read()).toMatchObject({ currentPrice: 1000, nextPollAt: ts(NOW + HOUR) });
  });
});

describe('several sites', () => {
  const yahooUrl = (id: string) => `https://auctions.yahoo.co.jp/jp/auction/${id}`;
  const yahooRef = (id: string) => db.doc(`users/alice/items/yahoo-${id}`);
  const addYahoo = (id: string) => yahooRef(id).set(item({ site: 'yahoo', url: yahooUrl(id) }));
  const yahoo = (): ListingSource => ({
    getListing: async (id) => ({
      result: { kind: 'ok', data: { ...listing, site: 'yahoo', url: yahooUrl(id) } },
      calls: 1,
    }),
  });

  it('one site refusing us does not stop another', async () => {
    await ref().set(item());
    await addYahoo('1256797253');
    const blocked: ListingSource = {
      getListing: () => Promise.reject(new RunError('Yahoo refused the request: HTTP 403')),
    };
    const sources = { ebay: ebaySource(fakeEbay()), yahoo: blocked };
    const runs = CIRCUIT_BREAKER.consecutiveFailureThreshold;
    let last;
    for (let i = 0; i <= runs; i++) {
      await ref().update({ nextPollAt: ts(NOW) });
      const at = NOW + i * MINUTE;
      last = await runPoll({ db, sources, now: () => at, sleep: async () => {} });
      expect(last.ebay).toMatchObject({ outcome: 'ok', written: 1 });
    }
    expect(last?.yahoo?.outcome).toBe('tripped');
    expect((await read(yahooRef('1256797253'))).consecutiveErrorCount).toBe(0);
  });

  it('spaces requests out, across runs too, and leaves the rest due', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => String(1256797200 + i));
    await Promise.all(ids.map(addYahoo));
    let clock = NOW;
    const asked: number[] = [];
    const source: ListingSource = {
      getListing: (id, askedAt) => {
        asked.push(askedAt);
        return yahoo().getListing(id, askedAt);
      },
    };
    const deps = {
      db,
      sources: { yahoo: source },
      now: () => clock,
      sleep: async (ms: number) => void (clock += ms),
    };
    const first = (await runPoll(deps)).yahoo!;
    expect(first.written).toBe(15); // 75 s at one per 5 s
    expect((await runPoll(deps)).yahoo).toMatchObject({ due: 5, written: 5 });
    const gaps = asked.slice(1).map((at, i) => at - asked[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(5_000);
  });

  it('never mixes up the same number on two sites', async () => {
    await yahooRef('x').set(item({ site: 'yahoo', url: url(ID) })); // an eBay link
    const source = yahoo();
    const spy = vi.spyOn(source, 'getListing');
    await runPoll({ db, sources: { yahoo: source }, now: () => NOW, sleep: async () => {} });
    expect(spy).not.toHaveBeenCalled();
    expect(await read(yahooRef('x'))).toMatchObject({ status: 'error', nextPollAt: null });
  });

  it('reminds and ends a visit-only item without fetching', async () => {
    const r = db.doc('users/alice/items/govdeals-1');
    const end = NOW + 5 * MINUTE;
    await r.set(
      item({
        site: 'govdeals',
        url: 'https://www.govdeals.com/asset/1/2',
        endTime: ts(end),
        notify: { ...item().notify, minutesBefore: 10 },
      }),
    );
    await runPoll({ db, sources: {}, now: () => NOW });
    expect((await db.collection('users/alice/alerts').get()).size).toBe(1);
    await runPoll({ db, sources: {}, now: () => end });
    expect(await read(r)).toMatchObject({ status: 'ended', nextPollAt: null });
  });
});

describe('site changed', () => {
  const garbled = (id: string): ListingResult => ({
    kind: 'ok',
    item: { ...live(id), title: undefined } as unknown as EbayApiItem,
  });
  const due = (n: number) => ref(legacy(n)).update({ nextPollAt: ts(NOW) });

  it('warns once a day when several listings stop making sense', async () => {
    await seed(2);
    const at = async (ms: number) => {
      await Promise.all([due(1), due(2)]);
      return (await run(fakeEbay(garbled), ms)).siteChanged;
    };
    expect(await at(NOW)).toBe(true);
    expect(await at(NOW + 23 * HOUR)).toBeUndefined();
    expect(await at(NOW + 24 * HOUR)).toBe(true);
  });

  it('adds up across runs, and a good read clears it', async () => {
    await seed(3);
    const only = (n: number) =>
      Promise.all([1, 2, 3].map((i) => ref(legacy(i)).update({ nextPollAt: null }))).then(() =>
        due(n),
      );
    await only(1);
    for (let i = 0; i < 3; i++) {
      await due(1);
      expect((await run(fakeEbay(garbled), NOW + i * MINUTE)).siteChanged).toBeUndefined();
    }
    await only(3);
    await run(fakeEbay(), NOW + 4 * MINUTE);
    await only(2);
    expect((await run(fakeEbay(garbled), NOW + 5 * MINUTE)).siteChanged).toBeUndefined();
    await only(1);
    expect((await run(fakeEbay(garbled), NOW + 6 * MINUTE)).siteChanged).toBe(true);
  });

  it('stays quiet in an outage', async () => {
    await seed(12);
    const summary = await run(fakeEbay(() => ({ kind: 'failed', message: 'HTTP 500' })));
    expect(summary).toMatchObject({ outcome: 'failed' });
    expect(summary.siteChanged).toBeUndefined();
  });

  it('still warns when so many are unreadable that the breaker trips', async () => {
    await seed(12);
    expect(await run(fakeEbay(garbled))).toMatchObject({ outcome: 'failed', siteChanged: true });
  });
});
