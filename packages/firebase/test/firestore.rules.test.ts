import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, it } from 'vitest';
import { deleteDoc, doc, getDoc, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

const RULES_PATH = fileURLToPath(new URL('../../../firestore.rules', import.meta.url));

// emulators:exec sets this; the default matches firebase.json.
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');

let testEnv: RulesTestEnvironment;

const ALICE = 'alice';
const BOB = 'bob';

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'dvl-auction-tracker',
    firestore: {
      rules: readFileSync(RULES_PATH, 'utf8'),
      host,
      port: Number(port),
    },
  });
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

const at = Timestamp.fromMillis(1_800_000_000_000);
const notify = {
  onOutbid: false,
  minutesBefore: 10,
  priceThreshold: null,
  priceThresholdDirection: null,
};
const user = {
  createdAt: at,
  email: 'a@example.com',
  displayName: null,
  itemCount: 0,
  defaultNotify: notify,
  fcmTokens: {},
};
/** Shaped like the oldest real items: no maxBid or lastReadAt. */
const item = {
  url: 'https://www.ebay.com/itm/358792978410',
  site: 'ebay',
  listingType: 'auction',
  addedVia: 'capture',
  createdAt: at,
  title: 'Boots',
  imageUrl: null,
  currency: 'USD',
  currentPrice: 1000,
  buyItNowPrice: null,
  bidCount: 1,
  endTime: at,
  status: 'active',
  bidStatus: 'unknown',
  lastPolled: null,
  nextPollAt: at,
  consecutiveErrorCount: 0,
  lastError: null,
  notify,
  notificationState: {
    endingSoonSentAt: null,
    outbidNotifiedPrice: null,
    priceThresholdSentAt: null,
  },
  group: null,
};
const ITEM = `users/${ALICE}/items/ebay-358792978410`;

const as = (uid: string) => testEnv.authenticatedContext(uid).firestore();
/** Write the way the poller does, past the rules. */
const seed = (path: string, data: object) =>
  testEnv.withSecurityRulesDisabled(async (admin) => {
    await setDoc(doc(admin.firestore(), path), data);
  });

describe('ownership', () => {
  const paths = [`users/${ALICE}`, ITEM, `${ITEM}/history/h1`, `users/${ALICE}/alerts/a1`];

  it.each(paths)('only the owner reads %s', async (path) => {
    await seed(path, { any: 'thing' });
    await assertSucceeds(getDoc(doc(as(ALICE), path)));
    await assertFails(getDoc(doc(as(BOB), path)));
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), path)));
  });

  it.each([
    [`users/${ALICE}`, user],
    [ITEM, item],
  ])('only the owner writes %s', async (path, data) => {
    await assertFails(setDoc(doc(as(BOB), path), data));
    await assertFails(setDoc(doc(testEnv.unauthenticatedContext().firestore(), path), data));
    await assertSucceeds(setDoc(doc(as(ALICE), path), data));
  });

  it('nobody reaches the poller state or unknown collections', async () => {
    await assertFails(getDoc(doc(as(ALICE), 'system/poller')));
    await assertFails(setDoc(doc(as(ALICE), `users/${ALICE}/other/x`), { a: 1 }));
  });
});

describe('items', () => {
  it.each([
    ['yahoo-1235846907', 'yahoo', 'https://auctions.yahoo.co.jp/jp/auction/1235846907'],
    ['yahoo-m1256626001', 'yahoo', 'https://auctions.yahoo.co.jp/jp/auction/m1256626001'],
    ['yahoo_flea-z755382954', 'yahoo_flea', 'https://paypayfleamarket.yahoo.co.jp/item/z755382954'],
  ])('accepts %s', async (id, site, url) => {
    const ref = doc(as(ALICE), `users/${ALICE}/items/${id}`);
    await assertSucceeds(setDoc(ref, { ...item, site, url, currency: 'JPY' }));
  });

  it.each<[string, object]>([
    ['an unknown site', { site: 'example' }],
    ['another address', { url: 'https://example.com/itm/358792978410' }],
    ['a different listing than its id', { url: 'https://www.ebay.com/itm/111111111111' }],
    ['a site that does not match its address', { site: 'yahoo' }],
    ['a fractional price', { currentPrice: 10.5 }],
    ['a negative max bid', { maxBid: -1 }],
    ['a text end time', { endTime: 'tomorrow' }],
    ['an unknown status', { status: 'won' }],
    ['a huge title', { title: 'x'.repeat(1001) }],
    ['an extra field', { note: 'hi' }],
    ['a broken reminder', { notify: { ...notify, minutesBefore: 'soon' } }],
    ['a missing field', { notificationState: {} }],
  ])('rejects %s, both new and as an edit', async (_, change) => {
    const ref = doc(as(ALICE), ITEM);
    await assertFails(setDoc(ref, { ...item, ...change }));
    await seed(ITEM, item);
    await assertFails(updateDoc(ref, change));
  });

  it('edits and deletes an old item, but keeps when it was added', async () => {
    await seed(ITEM, item);
    const ref = doc(as(ALICE), ITEM);
    await assertSucceeds(updateDoc(ref, { maxBid: 1500, 'notify.onOutbid': true }));
    await assertFails(updateDoc(ref, { createdAt: Timestamp.fromMillis(0) }));
    await assertSucceeds(deleteDoc(ref));
  });
});

describe('what only the poller writes', () => {
  it('alerts are read-only', async () => {
    const path = `users/${ALICE}/alerts/a1`;
    await assertFails(setDoc(doc(as(ALICE), path), { type: 'price' }));
    await seed(path, { type: 'price' });
    await assertFails(deleteDoc(doc(as(ALICE), path)));
  });

  it('history can be cleared but not made up', async () => {
    const path = `${ITEM}/history/h1`;
    await assertFails(setDoc(doc(as(ALICE), path), { price: 1 }));
    await seed(path, { price: 1 });
    await assertFails(updateDoc(doc(as(ALICE), path), { price: 2 }));
    await assertSucceeds(deleteDoc(doc(as(ALICE), path)));
  });
});

it('rejects a malformed account', async () => {
  const ref = doc(as(ALICE), `users/${ALICE}`);
  await assertFails(setDoc(ref, { ...user, itemCount: -1 }));
  await assertFails(setDoc(ref, { ...user, admin: true }));
  await assertSucceeds(setDoc(ref, user));
  await assertSucceeds(updateDoc(ref, { 'defaultNotify.minutesBefore': null }));
  await assertFails(deleteDoc(ref));
});
