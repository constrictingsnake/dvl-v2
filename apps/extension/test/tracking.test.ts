import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ITEMS, planItemWrite, type Item, type PollResult } from '@dvl/core';
import { closeDb, getDb } from '../lib/db';
import { readDefaultReminder, saveDefaultReminder } from '../lib/settings';
import {
  addItem,
  dueItems,
  listItems,
  readHistory,
  removeItem,
  retryItem,
  saveAlertSettings,
  saveCheck,
  subscribeToItems,
} from '../lib/tracking';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const HOUR = 3_600_000;
const EBAY = 'https://www.ebay.com/itm/358792978410';
const ID = 'ebay-358792978410';

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});
afterEach(closeDb);

const read = async (id = ID) => (await (await getDb()).get('items', id)) as Item;
const alerts = async () => (await getDb()).getAll('alerts');
const found = (price: number, endTimeMs = NOW + 48 * HOUR): PollResult => ({
  kind: 'ok',
  data: {
    url: EBAY,
    site: 'ebay',
    listingType: 'auction',
    title: 'Boots',
    imageUrl: null,
    currency: 'USD',
    currentPrice: price,
    buyItNowPrice: null,
    bidCount: 1,
    endTimeMs,
    ended: false,
    bidStatus: null,
  },
});
const check = (result: PollResult, at = NOW, id = ID) =>
  saveCheck(id, (item) => planItemWrite(item, result, at));

describe('adding', () => {
  it('is due at once, and the same listing under any link is one item', async () => {
    expect(await addItem(`${EBAY}?hash=abc`, NOW)).toBe('created');
    expect(await read()).toMatchObject({ url: EBAY, status: 'pending', nextPollAt: NOW });
    expect(await addItem(EBAY)).toBe('already tracked');
    expect(await Promise.all([addItem(EBAY), addItem(EBAY)])).not.toContain('created');
    expect(await listItems()).toHaveLength(1);
  });

  it('two clicks at once make one item', async () => {
    const outcomes = await Promise.all([addItem(EBAY), addItem(EBAY)]);
    expect(outcomes.sort()).toEqual(['already tracked', 'created']);
  });

  it('a proxy link is the Yahoo auction, in yen', async () => {
    await addItem(
      'https://zenmarket.jp/product.aspx?shop=jdirectitemsflea&itemCode=1235846907&q=3ds',
    );
    expect(await read('yahoo-1235846907')).toMatchObject({
      currency: 'JPY',
      url: 'https://auctions.yahoo.co.jp/jp/auction/1235846907',
    });
  });

  it('refuses other links and a full list', async () => {
    expect(await addItem('https://example.com/1')).toBe('not a listing');
    for (let i = 0; i < MAX_ITEMS; i++) await addItem(`https://www.ebay.com/itm/${1e11 + i}`);
    expect(await addItem(EBAY)).toBe('full');
    expect(await listItems()).toHaveLength(MAX_ITEMS);
  });

  it('starts with the default reminder', async () => {
    expect(await readDefaultReminder()).toBe(10);
    await saveDefaultReminder(null);
    await addItem(EBAY);
    expect((await read()).notify.minutesBefore).toBeNull();
  });
});

describe('due items', () => {
  it('finds one site, overdue first, and never those with no next check', async () => {
    await addItem(EBAY, NOW);
    await addItem('https://www.ebay.com/itm/100000000001', NOW - HOUR);
    await addItem('https://www.ebay.com/itm/100000000002', NOW + 1);
    await addItem('https://www.ebay.com/itm/100000000003', NOW);
    await check({ kind: 'not_found' }, NOW, 'ebay-100000000003'); // stops
    await addItem('https://auctions.yahoo.co.jp/jp/auction/1235846907', NOW);
    const ids = async (site: 'ebay' | 'yahoo' | 'yahoo_flea') =>
      (await dueItems(site, NOW)).map((i) => i.id);
    expect(await ids('ebay')).toEqual(['ebay-100000000001', ID]);
    expect(await ids('yahoo')).toEqual(['yahoo-1235846907']);
    expect(await ids('yahoo_flea')).toEqual([]);
  });
});

describe('saving a check', () => {
  beforeEach(() => addItem(EBAY, NOW));

  it('fills the item in and records the price only when it changes', async () => {
    await check(found(1000));
    await check(found(1000), NOW + HOUR);
    await check(found(1500), NOW + 2 * HOUR);
    expect(await read()).toMatchObject({ title: 'Boots', status: 'active', currentPrice: 1500 });
    expect(await readHistory(ID)).toEqual([
      { price: 1000, bidCount: 1, recordedAt: NOW },
      { price: 1500, bidCount: 1, recordedAt: NOW + 2 * HOUR },
    ]);
  });

  it('keeps an edit made at the same moment, and uses it', async () => {
    await check(found(1000));
    const settings = { minutesBefore: 30, priceThreshold: 1200, maxBid: 1400 };
    for (const both of [
      () => [saveAlertSettings(ID, settings, NOW), check(found(1500))],
      () => [check(found(1500)), saveAlertSettings(ID, settings, NOW)],
    ]) {
      await Promise.all(both());
      expect(await read()).toMatchObject({
        currentPrice: 1500,
        maxBid: 1400,
        notify: { minutesBefore: 30, priceThreshold: 1200, priceThresholdDirection: 'above' },
      });
    }
    // The edit came first the first time, so that check already knew about it.
    expect((await alerts()).map((a) => a.type).sort()).toEqual(['outbid', 'price']);
  });

  it('never brings back a removed item', async () => {
    await Promise.all([removeItem(ID), check(found(1000))]);
    expect(await listItems()).toEqual([]);
    expect(await check(found(1000))).toBe(false);
    expect(await readHistory(ID)).toEqual([]);
  });

  it('saves nothing at all if part of it fails', async () => {
    await check(found(1000));
    const before = await read();
    await expect(
      saveCheck(ID, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const unsavable = { price: 1, bidCount: null, recordedAt: (() => {}) as unknown as number };
    await expect(
      saveCheck(ID, () => ({ patch: { currentPrice: 1 }, history: unsavable, alerts: [] })),
    ).rejects.toThrow();
    expect(await read()).toEqual(before);
    expect(await readHistory(ID)).toHaveLength(1);
  });
});

describe('editing', () => {
  beforeEach(async () => {
    await addItem(EBAY, NOW);
    await check(found(1000));
  });
  const none = { minutesBefore: null, priceThreshold: null, maxBid: null };

  it('re-arms only the alert that changed, and makes the item due', async () => {
    await saveAlertSettings(ID, { minutesBefore: 10, priceThreshold: 900, maxBid: 900 }, NOW);
    await check(found(1000));
    const sent = (await read()).notificationState;
    expect(sent).toMatchObject({ priceThresholdSentAt: NOW, outbidNotifiedPrice: 1000 });
    await saveAlertSettings(ID, { minutesBefore: 10, priceThreshold: 900, maxBid: 950 }, NOW + 5);
    expect(await read()).toMatchObject({
      nextPollAt: NOW + 5,
      notificationState: { priceThresholdSentAt: NOW, outbidNotifiedPrice: null },
    });
  });

  it('saving the same settings changes nothing, and a stopped item stays stopped', async () => {
    const before = await read();
    await saveAlertSettings(ID, { ...none, minutesBefore: 10 }, NOW + 5);
    expect(await read()).toEqual(before);
    await check({ kind: 'not_found' });
    await saveAlertSettings(ID, none, NOW + 5);
    expect((await read()).nextPollAt).toBeNull();
  });

  it('retry makes a stopped item due and keeps the rest', async () => {
    const before = await read();
    await check({ kind: 'not_found' });
    expect(await retryItem(ID, NOW + 5)).toBe(true);
    expect(await read()).toEqual({ ...before, status: 'pending', nextPollAt: NOW + 5 });
    expect(await retryItem('ebay-1')).toBe(false);
  });

  it("removing takes the item's history and waiting alerts, and nobody else's", async () => {
    const other = 'https://www.ebay.com/itm/3587929784101'; // its id starts with the first one's
    await addItem(other, NOW);
    for (const id of [ID, `${ID}1`]) {
      await saveAlertSettings(id, { ...none, maxBid: 1 }, NOW);
      await check(found(2000), NOW, id);
    }
    expect(await alerts()).toHaveLength(2);
    await removeItem(ID);
    expect((await listItems()).map((i) => i.id)).toEqual([`${ID}1`]);
    expect((await alerts()).map((a) => a.itemId)).toEqual([`${ID}1`]);
    expect(await readHistory(ID)).toEqual([]);
    expect(await readHistory(`${ID}1`)).toHaveLength(1);
  });
});

it('open pages see changes, and stop when they unsubscribe', async () => {
  const seen: number[] = [];
  const stop = subscribeToItems((items) => seen.push(items.length));
  await vi.waitFor(() => expect(seen).toEqual([0]));
  await addItem(EBAY);
  await vi.waitFor(() => expect(seen.at(-1)).toBe(1));
  await removeItem(ID);
  await vi.waitFor(() => expect(seen.at(-1)).toBe(0));
  const count = seen.length;
  stop();
  await addItem(EBAY);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(seen).toHaveLength(count);
});

it('data survives closing and reopening', async () => {
  await addItem(EBAY, NOW);
  await check(found(1000));
  const before = await read();
  await closeDb();
  expect(await read()).toEqual(before);
  expect(await readHistory(ID)).toHaveLength(1);
});
