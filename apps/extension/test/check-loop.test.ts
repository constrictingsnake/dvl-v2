import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_RETENTION_DAYS,
  NEW_SITE,
  RunError,
  SITE_LIMITS,
  SITE_PAUSE,
  createEbayClient,
  ebaySource,
  yahooAuctionSource,
  type Item,
  type ListingSource,
  type PollResult,
} from '@dvl/core';
import type { Site } from '@dvl/adapters';
import { oneAtATime, readSite, readTroubles, runChecks, type CheckDeps } from '../lib/check-loop';
import { closeDb, getDb } from '../lib/db';
import { cleanUp } from '../lib/housekeeping';
import { alertText, notificationId, showAlerts, urlFromNotificationId } from '../lib/notify';
import { ebayTokens, readEbayKeys, saveEbayKeys } from '../lib/settings';
import { addItem, listItems, readHistory, removeItem, saveAlertSettings } from '../lib/tracking';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let clock = NOW;
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  clock = NOW;
});
afterEach(closeDb);

const legacy = (n: number) => String(10_000_000_000 + n); /* valid on both sites */
const link = (site: Site, id: string) =>
  site === 'ebay'
    ? `https://www.ebay.com/itm/${id}`
    : `https://auctions.yahoo.co.jp/jp/auction/${id}`;
const id = (n: number, site: Site = 'ebay') => `${site}-${legacy(n)}`;
const read = async (n = 1, site: Site = 'ebay') =>
  (await listItems()).find((i) => i.id === id(n, site)) as Item;
const patch = async (n: number, change: Partial<Item>) =>
  void (await (await getDb()).put('items', { ...(await read(n)), ...change }));

const live = (site: Site, listing: string, price = 1500, end = NOW + 48 * HOUR): PollResult => ({
  kind: 'ok',
  data: {
    url: link(site, listing),
    site,
    listingType: 'auction',
    title: 'Boots',
    imageUrl: null,
    currency: 'USD',
    currentPrice: price,
    buyItNowPrice: null,
    bidCount: 1,
    endTimeMs: end,
    ended: false,
    bidStatus: null,
  },
});

/** Fake site; `answer` decides each listing's result. */
function fake(
  site: Site,
  answer: (listing: string) => PollResult | Promise<PollResult> = (l) => live(site, l),
  calls = 1,
) {
  const asked: { listing: string; at: number }[] = [];
  const source: ListingSource = {
    async getListing(listing, at) {
      asked.push({ listing, at });
      return { result: await answer(listing), calls };
    },
  };
  return { source, asked };
}
const run = (sources: CheckDeps['sources'], extra: Partial<CheckDeps> = {}) =>
  runChecks({ sources, now: () => clock, sleep: async (ms) => void (clock += ms), ...extra });

/** n eBay items that were checked once before and are due now. */
async function seed(n: number, change: Partial<Item> = {}) {
  for (let i = 1; i <= n; i++) {
    await addItem(link('ebay', legacy(i)), NOW - HOUR);
    await patch(i, {
      title: 'Boots',
      currentPrice: 1000,
      bidCount: 1,
      status: 'active',
      endTime: NOW + 48 * HOUR,
      lastPolled: NOW - HOUR,
      nextPollAt: NOW,
      ...change,
    });
  }
}

describe('a run', () => {
  it('checks what is due and leaves the rest', async () => {
    await seed(2);
    await patch(2, { nextPollAt: NOW + 1 });
    const { source, asked } = fake('ebay');
    expect(await run({ ebay: source })).toEqual({ ebay: 'ok' });
    expect(asked.map((a) => a.listing)).toEqual([legacy(1)]);
    expect(await read(1)).toMatchObject({ currentPrice: 1500, nextPollAt: NOW + 6 * HOUR });
    expect(await run({ ebay: source })).toEqual({ ebay: 'idle' });
  });

  it('skips a site with no source and keeps its items due', async () => {
    await seed(1);
    expect(await run({})).toEqual({});
    expect((await read()).nextPollAt).toBe(NOW);
  });

  it('keeps edits and removals made while it was asking', async () => {
    await seed(2);
    const { source } = fake('ebay', async (l) => {
      if (l === legacy(1)) {
        await saveAlertSettings(
          id(1),
          { minutesBefore: null, priceThreshold: null, maxBid: 1200 },
          NOW,
        );
      } else await removeItem(id(2));
      return live('ebay', l);
    });
    await run({ ebay: source });
    expect(await read()).toMatchObject({ currentPrice: 1500, maxBid: 1200 });
    expect((await (await getDb()).getAll('alerts')).map((a) => a.type)).toEqual(['outbid']);
    expect(await read(2)).toBeUndefined();
  });

  it('a price from before the close is not final if the computer slept since', async () => {
    const end = NOW + MINUTE;
    await seed(1, { endTime: end });
    const { source } = fake('ebay', (l) => {
      clock += HOUR;
      return live('ebay', l, 1500, end);
    });
    await run({ ebay: source });
    const saved = await read();
    expect(saved.status).toBe('active');
    expect(saved.nextPollAt).toBeLessThan(clock); // still due: gets the real final price
  });

  it('being stopped halfway loses nothing: done items stay done, the rest stay due', async () => {
    const auctions = [1, 2, 3].map(legacy);
    for (const a of auctions) await addItem(link('yahoo', a), NOW);
    let answered = 0;
    const dies = fake('yahoo', (l) => {
      if (++answered === 3) return new Promise(() => {}); // the worker never gets the answer
      return live('yahoo', l);
    });
    void run({ yahoo: dies.source });
    await vi.waitFor(() => expect(answered).toBe(3));
    const due = (await listItems()).filter((i) => i.nextPollAt! <= clock);
    expect(due).toHaveLength(1);
    expect((await readSite('yahoo')).callsToday).toBe(3); // the lost call still counts
    const next = fake('yahoo');
    clock += MINUTE;
    expect(await run({ yahoo: next.source })).toEqual({ yahoo: 'ok' });
    expect(next.asked).toHaveLength(1);
    expect(await readHistory(due[0].id)).toHaveLength(1);
  });

  it('refuses an answer about a different listing', async () => {
    await seed(1);
    await run({ ebay: fake('ebay', () => live('ebay', legacy(9))).source });
    expect(await read()).toMatchObject({ currentPrice: 1000, consecutiveErrorCount: 1 });
  });
});

describe('pace', () => {
  it('spaces Yahoo requests out, across runs, and catches up without a burst', async () => {
    // A day of missed alarms: everything is overdue at once.
    for (let i = 1; i <= 20; i++) await addItem(link('yahoo', legacy(i)), NOW - 24 * HOUR);
    const { source, asked } = fake('yahoo');
    let runs = 0;
    while ((await run({ yahoo: source })).yahoo !== 'idle') {
      runs++;
      clock += 1_000; // the next run comes sooner than the gap
    }
    expect(asked).toHaveLength(20);
    expect(runs).toBeGreaterThan(1);
    const gaps = asked.slice(1).map((a, i) => a.at - asked[i].at);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(SITE_LIMITS.yahoo.gapMs);
  });

  it('tells Chrome it is busy before each request, never 30 s apart', async () => {
    for (let i = 1; i <= 9; i++) await addItem(link('yahoo', legacy(i)), NOW);
    const beats: number[] = [];
    await run({ yahoo: fake('yahoo').source }, { keepAlive: () => beats.push(clock) });
    expect(beats).toHaveLength(9);
    expect(Math.max(...beats.slice(1).map((b, i) => b - beats[i]))).toBeLessThan(30_000);
  });

  it('asks about auctions closing first', async () => {
    await addItem(link('yahoo', legacy(1)), NOW);
    await addItem(link('yahoo', legacy(2)), NOW);
    const db = await getDb();
    const [a, b] = await listItems();
    await db.put('items', { ...a, status: 'active', endTime: NOW + 30 * HOUR });
    await db.put('items', { ...b, status: 'active', endTime: NOW + 5 * MINUTE });
    const { source, asked } = fake('yahoo');
    await run({ yahoo: source });
    expect(asked.map((x) => x.listing)).toEqual([legacy(2), legacy(1)]);
  });

  it('overlapping calls share a run, and one made during it gets another', async () => {
    let runs = 0;
    let finish = () => {};
    const go = oneAtATime(() => {
      runs++;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    const first = go();
    void go();
    void go();
    expect(runs).toBe(1);
    finish();
    await vi.waitFor(() => expect(runs).toBe(2));
    finish();
    await first;
    void go();
    expect(runs).toBe(3);
    finish();
  });
});

describe('daily call limit', () => {
  const used = (callsToday: number) =>
    getDb().then((db) =>
      db.put('values', { ...NEW_SITE, callDay: '2027-01-10', callsToday }, 'site:ebay'),
    );

  it('stops at the limit and starts again the next day', async () => {
    await seed(1);
    await used(SITE_LIMITS.ebay.dailyCalls);
    const { source, asked } = fake('ebay');
    expect(await run({ ebay: source })).toEqual({ ebay: 'over budget' });
    expect(asked).toEqual([]);
    clock += 24 * HOUR;
    expect(await run({ ebay: source })).toEqual({ ebay: 'ok' });
    expect((await readSite('ebay')).callsToday).toBe(1);
  });

  it('keeps the last calls for auctions about to close', async () => {
    await seed(3);
    await patch(2, { endTime: NOW + 5 * MINUTE });
    await used(SITE_LIMITS.ebay.dailyCalls - 1);
    const { source, asked } = fake('ebay');
    await run({ ebay: source });
    expect(asked.map((a) => a.listing)).toEqual([legacy(2)]);
    expect(await read(1)).toMatchObject({ currentPrice: 1000, nextPollAt: NOW + HOUR });
  });

  it('counts the second call some listings need', async () => {
    await seed(2);
    await run({ ebay: fake('ebay', undefined, 2).source });
    expect((await readSite('ebay')).callsToday).toBe(4);
  });
});

describe('when things go wrong', () => {
  const down = () => fake('ebay', () => ({ kind: 'failed', message: 'HTTP 500' })).source;

  it('an outage pauses the site, blames no item, then recovers', async () => {
    await seed(12);
    expect(await run({ ebay: down() })).toEqual({ ebay: 'failed' });
    expect((await listItems()).every((i) => i.consecutiveErrorCount === 0)).toBe(true);
    expect(await run({ ebay: fake('ebay').source })).toEqual({ ebay: 'paused' });
    clock += SITE_PAUSE.seconds * 1000;
    expect(await run({ ebay: fake('ebay').source })).toEqual({ ebay: 'ok' });
    expect(await readSite('ebay')).toMatchObject({ failures: 0, pausedUntil: 0 });
  });

  it('one bad listing is its own problem', async () => {
    await seed(3);
    const { source } = fake('ebay', (l) =>
      l === legacy(1) ? { kind: 'failed', message: 'nope' } : live('ebay', l),
    );
    expect(await run({ ebay: source })).toEqual({ ebay: 'ok' });
    expect(await read(1)).toMatchObject({ consecutiveErrorCount: 1, lastError: 'nope' });
    expect(await read(2)).toMatchObject({ currentPrice: 1500 });
  });

  it('a crash in our own code is that one item, not the whole site', async () => {
    await seed(2);
    const { source } = fake('ebay', (l) => {
      if (l === legacy(1)) throw new TypeError('bug');
      return live('ebay', l);
    });
    expect(await run({ ebay: source })).toEqual({ ebay: 'ok' });
    expect((await read(1)).consecutiveErrorCount).toBe(1);
  });

  it('a dead connection is nobody’s fault, however long it lasts', async () => {
    await seed(2);
    const offline = fake('ebay', () => ({ kind: 'failed', message: 'x', noAnswer: true })).source;
    for (let i = 0; i < 30; i++, clock += MINUTE) await run({ ebay: offline });
    expect(await read()).toMatchObject({ consecutiveErrorCount: 0, status: 'active' });
    clock += SITE_PAUSE.seconds * 1000;
    expect(await run({ ebay: fake('ebay').source })).toEqual({ ebay: 'ok' });
  });

  it('a refusal stops that site after a few tries and leaves the others alone', async () => {
    await seed(1);
    await addItem(link('yahoo', legacy(1)), NOW);
    const refused = fake('ebay', () => Promise.reject(new RunError('HTTP 403')));
    for (let i = 0; i < SITE_PAUSE.consecutiveFailures; i++, clock += MINUTE) {
      const outcome = await run({ ebay: refused.source, yahoo: fake('yahoo').source });
      expect(outcome.ebay).toBe('failed');
    }
    expect(await run({ ebay: refused.source })).toEqual({ ebay: 'paused' });
    expect(refused.asked).toHaveLength(SITE_PAUSE.consecutiveFailures);
    expect((await read()).consecutiveErrorCount).toBe(0);
    expect(await read(1, 'yahoo')).toMatchObject({ currentPrice: 1500 });
  });

  it('notices a changed site from two unreadable listings, until one reads fine', async () => {
    await seed(3);
    const garbled = fake('ebay', () => ({ kind: 'failed', message: 'x', unreadable: true })).source;
    const only = async (n: number) => {
      for (const i of [1, 2, 3]) await patch(i, { nextPollAt: i === n ? clock : null });
    };
    const changed = async () => (await readTroubles()).length > 0;
    await only(1);
    await run({ ebay: garbled });
    await only(1);
    await run({ ebay: garbled });
    expect(await changed()).toBe(false);
    await only(2);
    await run({ ebay: garbled });
    expect(await changed()).toBe(true);
    await only(3);
    await run({ ebay: down() }); // an outage says nothing either way
    expect(await changed()).toBe(true);
    await only(3);
    await run({ ebay: fake('ebay').source });
    expect(await changed()).toBe(false);
  });
});

describe('what the user is told', () => {
  const html = (item: object) =>
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: { pageProps: { initialState: { item: { detail: { item } } } } },
    })}</script>`;
  const yahoo = (body: string, status = 200) =>
    yahooAuctionSource((async () => new Response(body, { status })) as typeof fetch);

  it('a real Yahoo page with a field gone shows as changed; an outage does not', async () => {
    for (const n of [1, 2]) await addItem(link('yahoo', legacy(n)), NOW);
    await run({ yahoo: yahoo('', 503) });
    expect(await readTroubles()).toEqual([]);
    const page = JSON.parse(
      readFileSync(
        new URL('../../../packages/adapters/fixtures/yahoo-auction.json', import.meta.url),
        'utf8',
      ),
    );
    delete page.title;
    clock += HOUR;
    await run({ yahoo: yahoo(html(page)) });
    expect(await readTroubles()).toEqual([{ site: 'yahoo', kind: 'changed' }]);
  });

  it('keys eBay stopped accepting, until they work or are replaced', async () => {
    await seed(1);
    const ebay = (status: number) =>
      ebaySource(
        createEbayClient({
          clientId: 'a',
          clientSecret: 'b',
          fetch: (async () => new Response('{}', { status })) as typeof fetch,
        }),
      );
    for (const status of [429, 503]) await run({ ebay: ebay(status) });
    expect(await readTroubles()).toEqual([]);
    const refused = [{ site: 'ebay', kind: 'keys refused' }];
    await run({ ebay: ebay(401) });
    expect(await readTroubles()).toEqual(refused);
    await run({ ebay: ebay(503) }); // proves nothing about the keys
    expect(await readTroubles()).toEqual(refused);
    await saveEbayKeys({ clientId: 'c', clientSecret: 'd' });
    expect(await readTroubles()).toEqual([]);
    await run({ ebay: ebay(401) });
    await run({ ebay: fake('ebay').source });
    expect(await readTroubles()).toEqual([]);
  });
});

describe('alerts', () => {
  const settings = { minutesBefore: null, priceThreshold: 1200, maxBid: null };

  it('shows each once, even if Chrome stops the worker while showing it', async () => {
    await seed(1);
    await saveAlertSettings(id(1), settings, NOW);
    const shown: string[] = [];
    const show = async (n: string) => void shown.push(n);
    await run(
      { ebay: fake('ebay').source },
      {
        onSaved: () =>
          showAlerts(async (n) => (await show(n), Promise.reject(new Error('stopped'))), NOW).catch(
            () => {},
          ),
      },
    );
    await showAlerts(show, NOW); // the next run
    await showAlerts(show, NOW);
    expect(shown).toHaveLength(2);
    expect(new Set(shown).size).toBe(1); // same id, so Chrome shows one notification
    await patch(1, { nextPollAt: NOW });
    await run({ ebay: fake('ebay').source });
    await showAlerts(show, NOW);
    expect(shown).toHaveLength(2);
  });

  it('drops one that no longer matters', async () => {
    await seed(1);
    await saveAlertSettings(id(1), settings, NOW);
    await run({ ebay: fake('ebay').source });
    const show = vi.fn(async () => {});
    await showAlerts(show, NOW + 49 * HOUR);
    expect(show).not.toHaveBeenCalled();
    expect(await (await getDb()).count('alerts')).toBe(0);
  });

  it('says what happened and opens only listings', () => {
    const alert = {
      id: 'a',
      type: 'ending_soon' as const,
      itemId: id(1),
      title: 'Boots',
      url: link('ebay', legacy(1)),
      price: 1500,
      currency: 'USD',
      endTime: NOW + 9 * MINUTE,
      relevantUntil: NOW + 9 * MINUTE,
    };
    expect(alertText(alert, NOW)).toEqual({ title: 'Ends in 9 min · $15.00', message: 'Boots' });
    expect(urlFromNotificationId(notificationId(alert))).toBe(alert.url);
    for (const url of ['javascript:alert(1)', `https://evil.test/${alert.url}`]) {
      expect(urlFromNotificationId(notificationId({ ...alert, url }))).toBeNull();
    }
  });
});

it('cleans up old history once a day', async () => {
  await seed(1);
  const db = await getDb();
  const keep = NOW - (HISTORY_RETENTION_DAYS - 2) * 24 * HOUR;
  const add = (recordedAt: number) =>
    db.add('history', { itemId: id(1), price: 1, bidCount: null, recordedAt });
  await add(keep - 48 * HOUR);
  await add(keep);
  await cleanUp(NOW);
  expect((await readHistory(id(1))).map((p) => p.recordedAt)).toEqual([keep]);
  await add(keep - 48 * HOUR);
  await cleanUp(NOW + HOUR);
  expect(await readHistory(id(1))).toHaveLength(2);
  await cleanUp(NOW + 24 * HOUR);
  expect(await readHistory(id(1))).toHaveLength(1);
});

it('changing the eBay keys drops the old token', async () => {
  await saveEbayKeys({ clientId: 'a', clientSecret: 'b' });
  await ebayTokens.set({ value: 't', expiresAt: 1 });
  expect(await ebayTokens.get()).toEqual({ value: 't', expiresAt: 1 });
  await saveEbayKeys({ clientId: 'c', clientSecret: 'd' });
  expect(await ebayTokens.get()).toBeNull();
  await saveEbayKeys(null);
  expect(await readEbayKeys()).toBeNull();
});
