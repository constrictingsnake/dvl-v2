// Saves from the watch button. Runs ONLY in the background worker, so it uses
// Firestore Lite: the full SDK needs XMLHttpRequest, which workers don't have.
// Keep the two SDKs in separate modules: one context, one SDK.
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore/lite';
import { getLiteDb, MAX_ITEMS_PER_USER } from '@dvl/firebase';
import { itemDocId, listingFromUrl } from '@dvl/adapters';
import { newItem } from './new-item';

/**
 * Track the listing whose watch button was clicked. Unwatching looks the same
 * from here, so an already tracked listing is left alone: users remove items in
 * the dashboard. The doc id comes from the listing, so the get() is the dedupe.
 */
export async function saveFromPage(
  uid: string,
  url: string,
): Promise<'created' | 'already tracked' | 'not a listing'> {
  const listing = listingFromUrl(url);
  if (!listing) return 'not a listing';
  const db = getLiteDb();
  const userRef = doc(db, 'users', uid);
  const itemRef = doc(db, 'users', uid, 'items', itemDocId(listing.site, listing.id));
  return runTransaction(db, async (tx) => {
    if ((await tx.get(itemRef)).exists()) return 'already tracked';
    const user = (await tx.get(userRef)).data();
    const count = user?.itemCount ?? 0;
    if (count >= MAX_ITEMS_PER_USER) throw new Error('Item Limit Reached');
    tx.set(itemRef, newItem(listing, 'capture', user?.defaultNotify, serverTimestamp()));
    tx.update(userRef, { itemCount: count + 1 });
    return 'created';
  });
}
