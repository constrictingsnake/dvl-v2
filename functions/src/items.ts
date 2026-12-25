import type { Firestore } from 'firebase-admin/firestore';
import { MAX_ITEMS_PER_USER } from '@dvl/firebase/limits';

/**
 * Makes the client's advisory item cap real: if this new item puts the user
 * over, remove it and correct itemCount. Safe to run twice for one event.
 */
export async function enforceItemCap(db: Firestore, uid: string, itemId: string): Promise<boolean> {
  const user = db.doc(`users/${uid}`);
  const items = user.collection('items');
  return db.runTransaction(async (tx) => {
    const [item, total] = [await tx.get(items.doc(itemId)), await tx.get(items.count())];
    const { count } = total.data();
    if (!item.exists || count <= MAX_ITEMS_PER_USER) return false;
    tx.delete(item.ref);
    tx.set(user, { itemCount: count - 1 }, { merge: true });
    return true;
  });
}

/** Deleting a doc leaves its subcollections behind, so clear the history too. */
export function deleteHistory(db: Firestore, uid: string, itemId: string): Promise<void> {
  return db.recursiveDelete(db.collection(`users/${uid}/items/${itemId}/history`));
}
