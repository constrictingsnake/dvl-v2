// Runs both item write paths against the Firestore emulator, under the real
// security rules, signed in as alice.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import * as full from 'firebase/firestore';
import * as lite from 'firebase/firestore/lite';
import type { Item, ItemData } from '@dvl/firebase';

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
const { upsertCapturedItem } = await import('../lib/capture-write');

const ID = '358792978410';
const itemRef = lite.doc(liteDb, 'users', UID, 'items', `ebay-${ID}`);
const userRef = lite.doc(liteDb, 'users', UID);
const readItem = async () => (await lite.getDoc(itemRef)).data() as Item;
const itemCount = async () => (await lite.getDoc(userRef)).data()?.itemCount;

const data: ItemData = {
  url: `https://www.ebay.com/itm/${ID}`,
  site: 'ebay',
  listingType: 'auction',
  title: 'Boots',
  imageUrl: null,
  currency: 'USD',
  currentPrice: 1000,
  buyItNowPrice: null,
  bidCount: 1,
  endTimeMs: 1_800_000_000_123,
  ended: false,
  bidStatus: null,
};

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
    await createPendingItem(UID, `${data.url}?hash=abc`);
    const item = await readItem();
    expect(item.status).toBe('pending');
    expect(item.nextPollAt?.toMillis()).toBe(item.createdAt.toMillis());
    expect(await itemCount()).toBe(1);
    await expect(createPendingItem(UID, data.url)).rejects.toThrow(/already/);
    expect(await itemCount()).toBe(1);
  });

  it('capture is due immediately, unless the listing already ended', async () => {
    expect(await upsertCapturedItem(UID, data, 'save')).toBe('created');
    const item = await readItem();
    expect(item.nextPollAt?.toMillis()).toBe(item.createdAt.toMillis());

    await lite.deleteDoc(itemRef);
    await upsertCapturedItem(UID, { ...data, ended: true }, 'save');
    expect((await readItem()).nextPollAt).toBeNull();
  });

  it('visits never create, and saves respect the cap', async () => {
    expect(await upsertCapturedItem(UID, data, 'visit')).toBe('ignored');
    await lite.updateDoc(userRef, { itemCount: 2 });
    await expect(upsertCapturedItem(UID, data, 'save')).rejects.toThrow(/Limit/);
  });
});

it('retry makes a stopped item due again and keeps everything else', async () => {
  await upsertCapturedItem(UID, data, 'save');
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
  await upsertCapturedItem(UID, data, 'save');
  const other = lite.collection(adminDb, 'users', UID, 'items', 'ebay-2', 'history');
  await lite.addDoc(other, { price: 1 });
  const history = lite.collection(adminDb, 'users', UID, 'items', `ebay-${ID}`, 'history');
  await Promise.all([1, 2, 3].map((price) => lite.addDoc(history, { price })));
  await removeItem(UID, `ebay-${ID}`);
  expect((await lite.getDocs(history)).size).toBe(0);
  expect((await lite.getDocs(other)).size).toBe(1);
  expect(await itemCount()).toBe(0);
});

describe('capture on a tracked item', () => {
  beforeEach(() => upsertCapturedItem(UID, data, 'save'));

  it('writes nothing when unchanged, ignoring sub-second end-time noise', async () => {
    const before = await readItem();
    const again = { ...data, endTimeMs: 1_800_000_000_999 };
    expect(await upsertCapturedItem(UID, again, 'visit')).toBe('unchanged');
    expect(await readItem()).toEqual(before);
  });

  it('updates a changed price and leaves the poll schedule alone', async () => {
    const before = await readItem();
    expect(await upsertCapturedItem(UID, { ...data, currentPrice: 1500 }, 'visit')).toBe('updated');
    expect(await readItem()).toEqual({ ...before, currentPrice: 1500 });
  });

  it('stops polling once the page shows the listing ended', async () => {
    await upsertCapturedItem(UID, { ...data, ended: true }, 'visit');
    expect(await readItem()).toMatchObject({ status: 'ended', nextPollAt: null });
  });

  it('restarts polling for an active item the poller gave up on', async () => {
    await lite.updateDoc(itemRef, {
      status: 'error',
      nextPollAt: null,
      consecutiveErrorCount: 10,
      lastError: 'boom',
    });
    expect(await upsertCapturedItem(UID, data, 'visit')).toBe('updated');
    const item = await readItem();
    expect(item).toMatchObject({ status: 'active', consecutiveErrorCount: 0, lastError: null });
    expect(item.nextPollAt).not.toBeNull();
  });

  it('hydrates a manual add', async () => {
    await lite.deleteDoc(itemRef);
    await createPendingItem(UID, data.url);
    expect(await upsertCapturedItem(UID, data, 'visit')).toBe('updated');
    expect(await readItem()).toMatchObject({
      status: 'active',
      title: 'Boots',
      addedVia: 'manual',
    });
  });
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
