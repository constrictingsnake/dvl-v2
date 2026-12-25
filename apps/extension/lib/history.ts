import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { getDb, type ItemHistory } from '@dvl/firebase';

const MAX_POINTS = 500;

export interface PricePoint {
  at: number; // epoch ms
  price: number; // minor units
  bidCount: number | null;
}

/** An item's recorded prices, oldest first (the newest 500). */
export async function fetchHistory(uid: string, itemId: string): Promise<PricePoint[]> {
  const { docs } = await getDocs(
    query(
      collection(getDb(), 'users', uid, 'items', itemId, 'history'),
      orderBy('recordedAt', 'desc'),
      limit(MAX_POINTS),
    ),
  );
  return docs
    .map((d) => d.data() as ItemHistory)
    .map(({ recordedAt, price, bidCount }) => ({ at: recordedAt.toMillis(), price, bidCount }))
    .reverse();
}
