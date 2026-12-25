import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAX_ITEMS, type Item } from '@dvl/core';
import { retryItem, saveAlertSettings, trackLink } from '../lib/actions';
import { closeDb, getDb } from '../lib/db';
import { formatMoney, parseMoneyInput, toMoneyInput } from '../lib/formatMoney';
import { formatEndTime, isEndingSoon } from '../lib/formatTime';
import { listItems } from '../lib/tracking';
import { selectVisibleItems, useAppStore } from '../store/useAppStore';

const sendMessage = vi.fn(async (_message: unknown) => {});
const LINK = 'https://auctions.yahoo.co.jp/jp/auction/x1000000001';
const CHECK = { type: 'check:now' };

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  sendMessage.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('browser', { runtime: { sendMessage } });
});
afterEach(closeDb);

it('a new link asks for a check; one that adds nothing says why and does not', async () => {
  await trackLink(LINK);
  expect(sendMessage.mock.calls).toEqual([[CHECK]]);
  await expect(trackLink(LINK)).rejects.toThrow('Already tracking');
  await expect(trackLink('https://example.com/')).rejects.toThrow("isn't an eBay");
  const [item] = await listItems();
  const db = await getDb();
  for (let i = 1; i < MAX_ITEMS; i++) await db.put('items', { ...item, id: `x${i}` });
  await expect(trackLink(LINK.replace('x1', 'x2'))).rejects.toThrow(String(MAX_ITEMS));
  expect(sendMessage).toHaveBeenCalledTimes(1);
});

it('edits are saved even if the worker does not answer', async () => {
  await trackLink(LINK);
  const [{ id }] = await listItems();
  sendMessage.mockRejectedValue(new Error('no worker'));
  await saveAlertSettings(id, { minutesBefore: 5, priceThreshold: null, maxBid: 900 });
  await retryItem(id);
  expect((await listItems())[0]).toMatchObject({ maxBid: 900, notify: { minutesBefore: 5 } });
  expect(sendMessage).toHaveBeenCalledTimes(3);
});

it('search, status filter and sort', () => {
  const item = (id: string, change: Partial<Item>) =>
    ({
      id,
      title: id,
      status: 'active',
      createdAt: 0,
      endTime: null,
      currentPrice: null,
      ...change,
    }) as Item;
  const store = useAppStore.getState();
  store.setItems([
    item('Boots', { endTime: 20, currentPrice: 5, createdAt: 1 }),
    item('Coat', { endTime: 10, currentPrice: 9, createdAt: 3, status: 'ended' }),
    item('Red boots', { createdAt: 2 }),
  ]);
  const shown = () => selectVisibleItems(useAppStore.getState()).map((i) => i.id);
  expect(useAppStore.getState().status).toBe('ready');
  expect(shown()).toEqual(['Coat', 'Boots', 'Red boots']); // no end time goes last
  store.setSort('price');
  expect(shown()).toEqual(['Boots', 'Coat', 'Red boots']);
  store.setSort('createdAt');
  expect(shown()).toEqual(['Coat', 'Red boots', 'Boots']);
  store.setSearch(' BOOTS ');
  expect(shown()).toEqual(['Red boots', 'Boots']);
  store.setSearch('');
  store.setStatusFilter('ended');
  expect(shown()).toEqual(['Coat']);
});

it('end times', () => {
  const now = Date.now();
  expect(formatEndTime(null)).toBe('-');
  expect(formatEndTime(now - 1)).toBe('Ended');
  expect(formatEndTime(now + 50 * 3_600_000 + 30_000)).toBe('2d 2h left');
  expect(isEndingSoon(now + 3_600_000)).toBe(true);
  expect(isEndingSoon(now + 5 * 3_600_000)).toBe(false);
  expect(isEndingSoon(null)).toBe(false);
});

it.each([
  ['125', 12500],
  ['125.5', 12550],
  ['$1,234.56', 123456],
  ['1.15', 115],
  ['0', 0],
  ['  ', null],
  ['12.345', undefined],
  ['1,23', undefined],
  ['-5', undefined],
  ['abc', undefined],
  ['12 34', undefined],
])('parseMoneyInput(%j) -> %s', (text, cents) => {
  expect(parseMoneyInput(text, 'USD')).toBe(cents);
  if (typeof cents === 'number') {
    expect(parseMoneyInput(toMoneyInput(cents, 'USD'), 'USD')).toBe(cents);
  }
});

it('handles yen, which has no cents', () => {
  expect(formatMoney(2728, 'JPY')).toMatch(/^[^\d]*2,728$/);
  expect(formatMoney(272800, 'USD')).toBe('$2,728.00');
  expect(parseMoneyInput('¥2,728', 'JPY')).toBe(2728);
  expect(parseMoneyInput('2728.50', 'JPY')).toBeUndefined();
  expect(toMoneyInput(2728, 'JPY')).toBe('2728');
  expect(toMoneyInput(5, 'USD')).toBe('0.05');
});
