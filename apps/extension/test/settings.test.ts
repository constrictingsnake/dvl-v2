import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ITEMS, NEW_SITE } from '@dvl/core';
import { exportBackup, importBackup } from '../lib/backup';
import { closeDb, getDb, siteKey } from '../lib/db';
import { ebayKeysProblem } from '../lib/ebay-keys';
import {
  ebayTokens,
  readDefaultReminder,
  saveDefaultReminder,
  saveEbayKeys,
} from '../lib/settings';
import { addItem, listItems, readHistory, saveAlertSettings, saveCheck } from '../lib/tracking';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const YAHOO = 'https://auctions.yahoo.co.jp/jp/auction/x1000000001';
const EBAY = 'https://www.ebay.com/itm/358792978410';
const KEYS = { clientId: 'me-app-PRD-123', clientSecret: 'PRD-very-secret' };

const freshBrowser = async () => {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
};
beforeEach(freshBrowser);
afterEach(closeDb);

describe('eBay keys', () => {
  const reply = (status: number, body: unknown = {}) =>
    new Response(JSON.stringify(body), { status });
  const token = () => reply(200, { access_token: 't', expires_in: 7200 });
  const notFound = () => reply(404, { errors: [{ errorId: 11003 }] });
  const problem = (login: () => Response, lookup = notFound) =>
    ebayKeysProblem(KEYS, (async (url: string) =>
      url.includes('oauth2') ? login() : lookup()) as typeof fetch);
  const offline = () => {
    throw new TypeError('Failed to fetch');
  };

  it('tells working, wrong and unlucky keys apart', async () => {
    expect(await problem(token)).toBeNull();
    expect(await problem(() => reply(401, { error: 'invalid_client' }))).toMatch(/didn't accept/);
    expect(await problem(token, () => reply(403))).toMatch(/won't show listings/);
    expect(await problem(token, () => reply(429))).toMatch(/used up/);
    for (const trouble of [offline, () => reply(503)]) {
      expect(await problem(trouble)).toMatch(/didn't answer/);
      expect(await problem(token, trouble)).toMatch(/didn't answer/);
    }
  });

  it('catches a bad paste without asking eBay', async () => {
    const ask = vi.fn();
    const check = (change: Partial<typeof KEYS>) => ebayKeysProblem({ ...KEYS, ...change }, ask);
    expect(await check({ clientSecret: '' })).toMatch(/both/);
    expect(await check({ clientId: 'me-app-SBX-123' })).toMatch(/Sandbox/);
    expect(await check({ clientSecret: 'PRD-…' })).toMatch(/didn't accept/);
    expect(ask).not.toHaveBeenCalled();
  });

  it('saving keys lets eBay be checked again, keeping the call count', async () => {
    const db = await getDb();
    const paused = { ...NEW_SITE, callsToday: 7, failures: 5, pausedUntil: NOW };
    await db.put('values', paused, siteKey('ebay'));
    await saveEbayKeys(KEYS);
    expect(await db.get('values', siteKey('ebay'))).toMatchObject({
      callsToday: 7,
      failures: 0,
      pausedUntil: 0,
    });
  });
});

describe('backup', () => {
  /** One live item with every kind of setting, one that ended. */
  async function fill() {
    await addItem(YAHOO, NOW);
    await addItem(EBAY, NOW);
    for (const [price, at] of [
      [1000, NOW],
      [1200, NOW + 1],
    ]) {
      await saveCheck('yahoo-x1000000001', () => ({
        patch: {
          title: 'Boots',
          imageUrl: 'https://img/a.jpg',
          currentPrice: price,
          bidCount: 2,
          status: 'active',
          endTime: NOW + 9e8,
          lastReadAt: at,
          lastPolled: at,
        },
        history: { price, bidCount: 2, recordedAt: at },
        alerts: [],
      }));
    }
    await saveAlertSettings(
      'yahoo-x1000000001',
      { minutesBefore: 30, priceThreshold: 5000, maxBid: 900 },
      NOW,
    );
    await saveCheck('ebay-358792978410', () => ({
      patch: { status: 'ended', nextPollAt: null, currentPrice: 77 },
      history: null,
      alerts: [],
    }));
    await saveDefaultReminder(60);
  }

  it('brings everything back into a fresh browser, except keys', async () => {
    await fill();
    await saveEbayKeys(KEYS);
    await ebayTokens.set({ value: 'secret-token', expiresAt: 1 });
    const before = [await listItems(), await readHistory('yahoo-x1000000001')];
    const file = await exportBackup(NOW);
    expect(file).not.toMatch(/very-secret|me-app|secret-token/);

    await freshBrowser();
    expect(await importBackup(file, NOW)).toEqual({ added: 2, kept: 0, skipped: 0 });
    expect([await listItems(), await readHistory('yahoo-x1000000001')]).toEqual(before);
    expect(await readDefaultReminder()).toBe(60);
  });

  it('leaves what is already here alone, so importing twice is harmless', async () => {
    await fill();
    const file = await exportBackup(NOW);
    await saveAlertSettings(
      'yahoo-x1000000001',
      { minutesBefore: null, priceThreshold: null, maxBid: 1 },
      NOW,
    );
    await saveDefaultReminder(5);
    const before = await listItems();
    expect(await importBackup(file, NOW)).toEqual({ added: 0, kept: 2, skipped: 0 });
    expect(await listItems()).toEqual(before);
    expect(await readHistory('yahoo-x1000000001')).toHaveLength(2);
    expect(await readDefaultReminder()).toBe(5);
  });

  it('checks old live items again, but not finished ones', async () => {
    await fill();
    const file = await exportBackup(NOW);
    await freshBrowser();
    await importBackup(file, NOW + 9e9);
    const next = Object.fromEntries((await listItems()).map((i) => [i.site, i.nextPollAt]));
    expect(next).toEqual({ yahoo: NOW + 9e9, ebay: null });
  });

  it('refuses other files and survives a damaged one', async () => {
    for (const bad of ['', 'nope', 'null', '[]', '{"items":[]}', '{"app":"auction-tracker"}']) {
      await expect(importBackup(bad)).rejects.toThrow("isn't an Auction Tracker backup");
    }
    const file = (items: unknown[], version = 1) =>
      JSON.stringify({ app: 'auction-tracker', version, items });
    await expect(importBackup(file([], 2))).rejects.toThrow('newer version');
    const junk = {
      url: YAHOO,
      id: 'other',
      title: 5,
      imageUrl: 'javascript:alert(1)',
      currency: 'nope',
      currentPrice: 1.5,
      endTime: 1e300,
      status: 'weird',
      notify: 'x',
      history: [{ price: -1 }, null, { price: 5, recordedAt: 6 }],
    };
    const result = await importBackup(file([null, { url: 'https://evil.test/' }, junk]), NOW);
    expect(result).toEqual({ added: 1, kept: 0, skipped: 2 });
    expect(await listItems()).toEqual([
      expect.objectContaining({
        id: 'yahoo-x1000000001',
        title: null,
        imageUrl: null,
        currency: 'JPY',
        currentPrice: null,
        endTime: null,
        status: 'pending',
        nextPollAt: NOW,
      }),
    ]);
    expect(await readHistory('yahoo-x1000000001')).toEqual([
      { price: 5, bidCount: null, recordedAt: 6 },
    ]);
  });

  it('stops at the item limit', async () => {
    const items = Array.from({ length: MAX_ITEMS + 3 }, (_, i) => ({
      url: YAHOO.replace('x1000000001', `x${2e9 + i}`),
    }));
    const file = JSON.stringify({ app: 'auction-tracker', version: 1, items });
    expect(await importBackup(file)).toEqual({ added: MAX_ITEMS, kept: 0, skipped: 3 });
  });
});
