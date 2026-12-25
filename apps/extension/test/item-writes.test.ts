// Runs both item write paths against the Firestore emulator, under the real
// security rules, signed in as alice.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import * as full from 'firebase/firestore';
import * as lite from 'firebase/firestore/lite';
import type { Item } from '@dvl/firebase';

const PROJECT = 'demo-ext-writes';
const UID = 'alice';
// emulators:exec sets this; the default matches firebase.json.
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const [host, port] = [HOST.split(':')[0], Number(HOST.split(':')[1])];
const dbs = vi.hoisted(() => ({ full: null as unknown, lite: null as unknown }));

vi.mock('@dvl/firebase', () => ({
  MAX_ITEMS_PER_USER: 2,
  getDb: () => dbs.full,
  getLiteDb: () => dbs.lite,
}));

// Two apps because one context may only register one Firestore SDK.
const fullApp = initializeApp({ projectId: PROJECT, apiKey: 'x' }, 'full');
const liteApp = initializeApp({ projectId: PROJECT, apiKey: 'x' }, 'lite');
const mockUserToken = { user_id: UID };
const fullDb = full.getFirestore(fullApp);
full.connectFirestoreEmulator(fullDb, host, port, { mockUserToken });
const liteDb = lite.getFirestore(liteApp);
lite.connectFirestoreEmulator(liteDb, host, port, { mockUserToken });
// The emulator treats this token as the poller's: no rules.
const adminApp = initializeApp({ projectId: PROJECT, apiKey: 'x' }, 'admin');
const adminDb = lite.getFirestore(adminApp);
lite.connectFirestoreEmulator(adminDb, host, port, { mockUserToken: 'owner' });
dbs.full = fullDb;
dbs.lite = liteDb;

const { createPendingItem, removeItem, retryItem } = await import('../lib/items');
const { saveFromPage } = await import('../lib/capture-write');

const ID = '358792978410';
const itemRef = lite.doc(liteDb, 'users', UID, 'items', `ebay-${ID}`);
const userRef = lite.doc(liteDb, 'users', UID);
const readItem = async () => (await lite.getDoc(itemRef)).data() as Item;
const itemCount = async () => (await lite.getDoc(userRef)).data()?.itemCount;

const URL = `https://www.ebay.com/itm/${ID}`;

beforeEach(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {
    method: 'DELETE',
  });
  await lite.setDoc(userRef, {
    createdAt: lite.serverTimestamp(),
    email: null,
    displayName: null,
    itemCount: 0,
    defaultNotify: {
      onOutbid: false,
      minutesBefore: null,
      priceThreshold: null,
      priceThresholdDirection: null,
    },
    fcmTokens: {},
  });
});

afterAll(() => Promise.all([deleteApp(fullApp), deleteApp(liteApp), deleteApp(adminApp)]));

describe('item creation', () => {
  it('manual add is due for polling immediately', async () => {
    await createPendingItem(UID, `${URL}?hash=abc`);
    const item = await readItem();
    expect(item.status).toBe('pending');
    expect(item.nextPollAt?.toMillis()).toBe(item.createdAt.toMillis());
    expect(await itemCount()).toBe(1);
    await expect(createPendingItem(UID, URL)).rejects.toThrow(/already/);
    expect(await itemCount()).toBe(1);
  });

  it('a watch click saves the same item a pasted link would, once', async () => {
    expect(await saveFromPage(UID, `${URL}?hash=abc`)).toBe('created');
    const saved = await readItem();
    expect(saved.nextPollAt?.toMillis()).toBe(saved.createdAt.toMillis());
    expect(await saveFromPage(UID, URL)).toBe('already tracked');
    await expect(createPendingItem(UID, URL)).rejects.toThrow(/already/);
    expect(await readItem()).toEqual(saved);
    expect(await itemCount()).toBe(1);

    await removeItem(UID, `ebay-${ID}`);
    await createPendingItem(UID, URL);
    const { createdAt, nextPollAt, ...pasted } = await readItem();
    expect(createdAt).toEqual(nextPollAt);
    expect({ ...saved, ...pasted, addedVia: 'capture' }).toEqual(saved);
  });

  it('a watch click respects the cap and ignores other pages', async () => {
    expect(await saveFromPage(UID, 'https://www.ebay.com/sch/i.html?_nkw=boots')).toBe(
      'not a listing',
    );
    await lite.updateDoc(userRef, { itemCount: 2 });
    await expect(saveFromPage(UID, URL)).rejects.toThrow(/Limit/);
  });

  it('uses the default reminder', async () => {
    await lite.updateDoc(userRef, { 'defaultNotify.minutesBefore': 15 });
    await saveFromPage(UID, URL);
    expect((await readItem()).notify.minutesBefore).toBe(15);
  });
});

it('retry makes a stopped item due again and keeps everything else', async () => {
  await saveFromPage(UID, URL);
  const before = await readItem();
  await lite.updateDoc(itemRef, {
    status: 'error',
    nextPollAt: null,
    consecutiveErrorCount: 10,
    lastError: 'HTTP 500',
  });
  await retryItem(UID, `ebay-${ID}`);
  const { nextPollAt, ...item } = await readItem();
  expect(nextPollAt!.toMillis()).toBeGreaterThanOrEqual(before.nextPollAt!.toMillis());
  expect({ ...item, nextPollAt: before.nextPollAt }).toEqual({ ...before, status: 'pending' });
});

it('removing an item clears its price history and only its own', async () => {
  await saveFromPage(UID, URL);
  const other = lite.collection(adminDb, 'users', UID, 'items', 'ebay-2', 'history');
  await lite.addDoc(other, { price: 1 });
  const history = lite.collection(adminDb, 'users', UID, 'items', `ebay-${ID}`, 'history');
  await Promise.all([1, 2, 3].map((price) => lite.addDoc(history, { price })));
  await removeItem(UID, `ebay-${ID}`);
  expect((await lite.getDocs(history)).size).toBe(0);
  expect((await lite.getDocs(other)).size).toBe(1);
  expect(await itemCount()).toBe(0);
});

it('a proxy link and a Yahoo link are one item, priced in yen', async () => {
  const proxy =
    'https://zenmarket.jp/product.aspx?shop=jdirectitemsflea&itemCode=1235846907&q=3ds&p=1';
  await createPendingItem(UID, proxy);
  const ref = lite.doc(liteDb, 'users', UID, 'items', 'yahoo-1235846907');
  expect((await lite.getDoc(ref)).data()).toMatchObject({
    site: 'yahoo',
    currency: 'JPY',
    url: 'https://auctions.yahoo.co.jp/jp/auction/1235846907',
  });
  await expect(
    createPendingItem(UID, 'https://auctions.yahoo.co.jp/jp/auction/1235846907'),
  ).rejects.toThrow(/already/);
  await expect(createPendingItem(UID, 'https://example.com/1')).rejects.toThrow(/listing/);
  expect(await itemCount()).toBe(1);
});
