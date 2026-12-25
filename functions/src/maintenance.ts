import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { MAX_ITEMS_PER_USER } from '@dvl/firebase/limits';
import { enforceItemCap } from './items';

const DAY_MS = 24 * 60 * 60_000;
const DELETE_BATCH = 500;

/**
 * Once-a-day cleanup, for running without Cloud Functions triggers or TTL (both
 * need billing): delete expired price history and enforce the item cap.
 * Returns null if it already ran within the last day.
 */
export async function runMaintenance(db: Firestore, nowMs: number) {
  const ref = db.doc('system/maintenance');
  const lastRun = (await ref.get()).get('lastRun') as Timestamp | undefined;
  if (lastRun && nowMs - lastRun.toMillis() < DAY_MS) return null;

  let expired = 0;
  const query = db
    .collectionGroup('history')
    .where('expireAt', '<=', Timestamp.fromMillis(nowMs))
    .limit(DELETE_BATCH);
  for (;;) {
    const { docs } = await query.get();
    if (docs.length === 0) break;
    const batch = db.batch();
    for (const doc of docs) batch.delete(doc.ref);
    await batch.commit();
    expired += docs.length;
  }

  let overCap = 0;
  for (const user of await db.collection('users').listDocuments()) {
    const items = user.collection('items');
    const excess = (await items.count().get()).data().count - MAX_ITEMS_PER_USER;
    if (excess <= 0) continue;
    const newest = await items.orderBy('createdAt', 'desc').limit(excess).get();
    for (const item of newest.docs) {
      if (await enforceItemCap(db, user.id, item.id)) overCap++;
    }
  }

  await ref.set({ lastRun: Timestamp.fromMillis(nowMs) });
  return { expired, overCap };
}
