import { Timestamp, type Firestore, type Query } from 'firebase-admin/firestore';
import { MAX_ITEMS_PER_USER } from '@dvl/firebase/limits';
import { enforceItemCap } from './items';

const DAY_MS = 24 * 60 * 60_000;
const ALERT_RETENTION_DAYS = 7;
const DELETE_BATCH = 500;

/**
 * Once-a-day cleanup, for running without Cloud Functions triggers or TTL (both
 * need billing): delete expired price history and old alerts, enforce the item cap.
 * Returns null if it already ran within the last day.
 */
export async function runMaintenance(db: Firestore, nowMs: number) {
  const ref = db.doc('system/maintenance');
  const lastRun = (await ref.get()).get('lastRun') as Timestamp | undefined;
  if (lastRun && nowMs - lastRun.toMillis() < DAY_MS) return null;

  const expired = await deleteAll(
    db,
    db.collectionGroup('history').where('expireAt', '<=', Timestamp.fromMillis(nowMs)),
  );

  let overCap = 0;
  for (const user of await db.collection('users').listDocuments()) {
    const cutoff = Timestamp.fromMillis(nowMs - ALERT_RETENTION_DAYS * DAY_MS);
    await deleteAll(db, user.collection('alerts').where('createdAt', '<=', cutoff));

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

async function deleteAll(db: Firestore, query: Query): Promise<number> {
  let deleted = 0;
  for (;;) {
    const { docs } = await query.limit(DELETE_BATCH).get();
    if (docs.length === 0) return deleted;
    const batch = db.batch();
    for (const doc of docs) batch.delete(doc.ref);
    await batch.commit();
    deleted += docs.length;
  }
}
