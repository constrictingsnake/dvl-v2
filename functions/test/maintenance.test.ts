import { afterAll, beforeEach, expect, it } from 'vitest';
import { MAX_ITEMS_PER_USER } from '@dvl/firebase/limits';
import { runMaintenance } from '../src/maintenance';
import { emulatorDb } from './emulator';
import { HOUR, NOW, ts } from './fixtures';

const { db, clear, close } = emulatorDb('demo-fn-maintenance');
beforeEach(clear);
afterAll(close);

it('deletes only expired history, including leftovers of removed items', async () => {
  const history = db.collection('users/a/items/gone/history');
  await history.doc('old').set({ expireAt: ts(NOW - 1) });
  await history.doc('new').set({ expireAt: ts(NOW + 1) });
  expect(await runMaintenance(db, NOW)).toEqual({ expired: 1, overCap: 0 });
  expect((await history.get()).docs.map((d) => d.id)).toEqual(['new']);
});

it('deletes alerts older than a week', async () => {
  await db.doc('users/a').set({});
  const alerts = db.collection('users/a/alerts');
  await alerts.doc('old').set({ createdAt: ts(NOW - 7 * 24 * HOUR) });
  await alerts.doc('new').set({ createdAt: ts(NOW - 6 * 24 * HOUR) });
  await runMaintenance(db, NOW);
  expect((await alerts.get()).docs.map((d) => d.id)).toEqual(['new']);
});

it('runs once a day', async () => {
  expect(await runMaintenance(db, NOW)).not.toBeNull();
  expect(await runMaintenance(db, NOW + 23 * HOUR)).toBeNull();
  expect(await runMaintenance(db, NOW + 24 * HOUR)).not.toBeNull();
});

it('removes the newest items over the cap', async () => {
  const items = db.collection('users/a/items');
  const batch = db.batch();
  for (let i = 0; i < MAX_ITEMS_PER_USER + 2; i++) {
    batch.set(items.doc(`i${i}`), { createdAt: ts(NOW + i) });
  }
  await batch.commit();
  expect((await runMaintenance(db, NOW))?.overCap).toBe(2);
  expect((await items.count().get()).data().count).toBe(MAX_ITEMS_PER_USER);
  expect((await items.doc('i0').get()).exists).toBe(true);
  expect((await items.doc(`i${MAX_ITEMS_PER_USER + 1}`).get()).exists).toBe(false);
}, 30_000);
