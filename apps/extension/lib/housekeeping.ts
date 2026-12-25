import { HISTORY_RETENTION_DAYS } from '@dvl/core';
import { change, getDb } from './db';

const DAY_MS = 24 * 60 * 60_000;
const LAST = 'lastCleanup';

/** Once a day, delete price history past its keep-by date. */
export async function cleanUp(now = Date.now()): Promise<void> {
  const last = (await (await getDb()).get('values', LAST)) as number | undefined;
  if (last !== undefined && now - last < DAY_MS && now >= last) return;
  await change(['history', 'values'], async (tx) => {
    const old = IDBKeyRange.upperBound(now - HISTORY_RETENTION_DAYS * DAY_MS);
    const history = tx.objectStore('history');
    for (const key of await history.index('recordedAt').getAllKeys(old)) await history.delete(key);
    await tx.objectStore('values').put(now, LAST);
  });
}
