import { afterAll, beforeEach, expect, it } from 'vitest';
import { emulatorDb } from './emulator';

const { db, clear, close } = emulatorDb('demo-fn-harness');

beforeEach(clear);
afterAll(close);

it('reads and writes the Firestore emulator through the Admin SDK', async () => {
  await db.doc('users/alice').set({ itemCount: 1 });
  expect((await db.doc('users/alice').get()).data()).toEqual({ itemCount: 1 });
  await clear();
  expect((await db.doc('users/alice').get()).exists).toBe(false);
});
