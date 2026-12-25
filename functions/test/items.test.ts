import { afterAll, beforeEach, expect, it } from 'vitest';
import { MAX_ITEMS_PER_USER } from '@dvl/firebase/limits';
import { deleteHistory, enforceItemCap } from '../src/items';
import { emulatorDb } from './emulator';

const { db, clear, close } = emulatorDb('demo-fn-items');
beforeEach(clear);
afterAll(close);

const items = db.collection('users/alice/items');
const count = async () => (await items.count().get()).data().count;

async function seed(n: number) {
  const batch = db.batch();
  for (let i = 0; i < n; i++) batch.set(items.doc(`i${i}`), { n: i });
  await batch.commit();
}

it('leaves a user at the cap alone', async () => {
  await seed(MAX_ITEMS_PER_USER);
  expect(await enforceItemCap(db, 'alice', 'i0')).toBe(false);
  expect(await count()).toBe(MAX_ITEMS_PER_USER);
});

it('removes only the excess when several creates race past the cap', async () => {
  await seed(MAX_ITEMS_PER_USER + 2);
  const racing = [1, 2, 3, 4].map((n) => `i${MAX_ITEMS_PER_USER + 2 - n}`);
  await Promise.all(racing.map((id) => enforceItemCap(db, 'alice', id)));
  expect(await count()).toBe(MAX_ITEMS_PER_USER);
  expect((await db.doc('users/alice').get()).data()?.itemCount).toBe(MAX_ITEMS_PER_USER);
  // the same event delivered again changes nothing
  for (const id of racing) await enforceItemCap(db, 'alice', id);
  expect(await count()).toBe(MAX_ITEMS_PER_USER);
}, 30_000); // competing transactions back off for seconds on the emulator

it("deletes one item's history and nothing else", async () => {
  await items.doc('a').collection('history').add({ price: 1 });
  await items.doc('a').collection('history').add({ price: 2 });
  await items.doc('b').collection('history').add({ price: 3 });
  await deleteHistory(db, 'alice', 'a');
  expect((await db.collectionGroup('history').get()).size).toBe(1);
});
