import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import * as full from 'firebase/firestore';
import * as lite from 'firebase/firestore/lite';
import type { Alert, Item, WithId } from '@dvl/firebase';

const PROJECT = 'demo-ext-alerts';
const UID = 'alice';
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const [host, port] = [HOST.split(':')[0], Number(HOST.split(':')[1])];
const dbs = vi.hoisted(() => ({ full: null as unknown, lite: null as unknown }));
vi.mock('@dvl/firebase', () => ({ getDb: () => dbs.full, getLiteDb: () => dbs.lite }));

const fullApp = initializeApp({ projectId: PROJECT, apiKey: 'x' }, 'full');
const liteApp = initializeApp({ projectId: PROJECT, apiKey: 'x' }, 'lite');
const mockUserToken = { user_id: UID };
const fullDb = full.getFirestore(fullApp);
full.connectFirestoreEmulator(fullDb, host, port, { mockUserToken });
const db = lite.getFirestore(liteApp);
lite.connectFirestoreEmulator(db, host, port, { mockUserToken });
// The emulator treats this token as the poller's: no rules.
const adminApp = initializeApp({ projectId: PROJECT, apiKey: 'x' }, 'admin');
const adminDb = lite.getFirestore(adminApp);
lite.connectFirestoreEmulator(adminDb, host, port, { mockUserToken: 'owner' });
dbs.full = fullDb;
dbs.lite = db;

const { alertText, deliverAlerts, notificationId, urlFromNotificationId } =
  await import('../lib/alerts');
const { parseMoneyInput, saveAlertSettings, toMoneyInput } = await import('../lib/alert-settings');
const { formatMoney } = await import('../lib/formatMoney');
const { fetchHistory } = await import('../lib/history');

const NOW = Date.parse('2027-01-10T12:00:00Z');
const MINUTE = 60_000;
const ts = (ms: number) => lite.Timestamp.fromMillis(ms);
const url = 'https://www.ebay.com/itm/358792978410';

beforeEach(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {
    method: 'DELETE',
  });
});
afterAll(() => Promise.all([deleteApp(fullApp), deleteApp(liteApp), deleteApp(adminApp)]));

const alert = (createdMs: number, overrides: Partial<Alert> = {}): Alert => ({
  type: 'price',
  itemId: 'ebay-358792978410',
  title: 'Boots',
  url,
  price: 1500,
  currency: 'USD',
  endTime: ts(NOW + 9 * MINUTE),
  createdAt: ts(createdMs),
  relevantUntil: ts(NOW + 9 * MINUTE),
  ...overrides,
});
const save = (id: string, data: Alert) =>
  lite.setDoc(lite.doc(adminDb, 'users', UID, 'alerts', id), data);

describe('deliverAlerts', () => {
  type Position = { since: number; seen: string[] } | null;
  let position: Position;
  let shown: string[];
  const store = {
    get: async () => position,
    set: async (next: NonNullable<Position>) => void (position = next),
  };
  const check = (now: number) => deliverAlerts(UID, store, async (a) => void shown.push(a.id), now);
  beforeEach(() => {
    position = { since: NOW - 10 * MINUTE, seen: [] };
    shown = [];
  });

  it('skips the backlog on first run, then shows what comes after', async () => {
    position = null;
    await save('old', alert(NOW - 5 * MINUTE));
    await check(NOW);
    await save('new', alert(NOW + 1000));
    await check(NOW + MINUTE);
    expect(shown).toEqual(['new']);
  });

  it('shows each alert once', async () => {
    await save('a', alert(NOW - MINUTE));
    for (let i = 0; i < 4; i++) await check(NOW + i * MINUTE);
    expect(shown).toEqual(['a']);
  });

  it('catches an alert that became visible late, behind one already shown', async () => {
    await save('b', alert(NOW));
    await check(NOW);
    await save('a', alert(NOW - 1000));
    await check(NOW + MINUTE);
    expect(shown).toEqual(['b', 'a']);
  });

  it('drops alerts that no longer matter, for good', async () => {
    await save('late', alert(NOW - MINUTE, { relevantUntil: ts(NOW - 1) }));
    await check(NOW);
    expect(shown).toEqual([]);
    expect(position?.seen).toEqual(['late']);
  });

  it('shows it again if the browser failed to', async () => {
    await save('a', alert(NOW - MINUTE));
    const fail = () => Promise.reject(new Error('no'));
    await expect(deliverAlerts(UID, store, fail, NOW)).rejects.toThrow('no');
    await check(NOW);
    expect(shown).toEqual(['a']);
  });
});

it('words each alert', () => {
  expect(alertText(alert(NOW, { type: 'ending_soon' }), NOW)).toEqual({
    title: 'Ends in 9 min · $15.00',
    message: 'Boots',
  });
  expect(alertText(alert(NOW, { type: 'outbid' }), NOW).title).toBe('Past your max bid · $15.00');
  expect(alertText(alert(NOW), NOW).title).toBe('Price alert · $15.00');
});

it('opens only eBay listings from a notification click', () => {
  const id = (link: string) => notificationId({ ...alert(NOW, { url: link }), id: 'a1' });
  expect(urlFromNotificationId(id(url))).toBe(url);
  expect(urlFromNotificationId(id('javascript:alert(1)'))).toBeNull();
  expect(urlFromNotificationId(id('https://evil.test/https://www.ebay.com/itm/1'))).toBeNull();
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
  expect(alertText(alert(NOW, { price: 2728, currency: 'JPY' }), NOW).title).toContain('2,728');
});

describe('saveAlertSettings', () => {
  const ref = lite.doc(db, 'users', UID, 'items', 'ebay-358792978410');
  const stored = {
    url,
    site: 'ebay',
    listingType: 'auction',
    addedVia: 'capture',
    createdAt: ts(NOW),
    title: 'Boots',
    imageUrl: null,
    currency: 'USD',
    currentPrice: 1000,
    buyItNowPrice: null,
    bidCount: 1,
    endTime: ts(NOW),
    status: 'active',
    bidStatus: 'unknown',
    lastPolled: ts(NOW),
    consecutiveErrorCount: 0,
    lastError: null,
    group: null,
    nextPollAt: ts(NOW),
    notify: {
      onOutbid: false,
      minutesBefore: 10,
      priceThreshold: null,
      priceThresholdDirection: null,
    },
    notificationState: {
      endingSoonSentAt: ts(NOW),
      outbidNotifiedPrice: 900,
      priceThresholdSentAt: ts(NOW),
    },
  };
  const read = async () =>
    ({ ...(await lite.getDoc(ref)).data(), id: 'ebay-358792978410' }) as WithId<Item>;

  it('re-arms only what changed and makes the item due', async () => {
    await lite.setDoc(ref, stored); // no maxBid field, like items from before Phase 4
    const settings = { minutesBefore: 10, priceThreshold: 2000, maxBid: 1500 };
    await saveAlertSettings(UID, await read(), settings);
    const saved = await read();
    expect(saved).toMatchObject({
      maxBid: 1500,
      notify: {
        onOutbid: true,
        minutesBefore: 10,
        priceThreshold: 2000,
        priceThresholdDirection: 'above',
      },
      notificationState: { outbidNotifiedPrice: null, priceThresholdSentAt: null },
    });
    expect(saved.notificationState.endingSoonSentAt?.toMillis()).toBe(NOW);
    expect(saved.nextPollAt?.toMillis()).not.toBe(NOW);

    // saving the same thing again writes nothing
    await saveAlertSettings(UID, saved, settings);
    expect((await read()).nextPollAt).toEqual(saved.nextPollAt);

    await saveAlertSettings(UID, saved, { minutesBefore: 10, priceThreshold: null, maxBid: null });
    expect(await read()).toMatchObject({
      maxBid: null,
      notify: { onOutbid: false, priceThreshold: null, priceThresholdDirection: null },
    });
  });

  it('does not restart polling for an item that stopped', async () => {
    await lite.setDoc(ref, { ...stored, nextPollAt: null });
    await saveAlertSettings(UID, await read(), {
      minutesBefore: 5,
      priceThreshold: null,
      maxBid: null,
    });
    expect((await read()).nextPollAt).toBeNull();
  });
});

it('fetchHistory returns oldest first', async () => {
  const history = lite.collection(adminDb, 'users', UID, 'items', 'ebay-358792978410', 'history');
  for (const [at, price] of [
    [NOW + 2, 300],
    [NOW, 100],
    [NOW + 1, 200],
  ]) {
    await lite.addDoc(history, { recordedAt: ts(at), price, bidCount: 1 });
  }
  expect((await fetchHistory(UID, 'ebay-358792978410')).map((p) => p.price)).toEqual([
    100, 200, 300,
  ]);
});
