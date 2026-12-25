// Everything the local version stores lives in one IndexedDB database, shared by
// the worker, popup and dashboard.
import {
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  type StoreNames,
} from 'idb';
import type { Site } from '@dvl/adapters';
import type { Alert, Item, PricePoint } from '@dvl/core';

interface Schema extends DBSchema {
  items: {
    key: string;
    value: Item;
    /** [site, nextPollAt]. Items with nextPollAt null aren't in it, so "never check" is free. */
    indexes: { due: [string, number] };
  };
  history: {
    key: number;
    value: PricePoint & { itemId: string };
    indexes: { item: [string, number]; recordedAt: number };
  };
  /** Waiting to be shown; removed once they are. */
  alerts: { key: string; value: Alert; indexes: { item: string } };
  /** Single values: settings, per-site state. */
  values: { key: string; value: unknown };
}

export type Db = IDBPDatabase<Schema>;

const NAME = 'auction-tracker';
/** Released versions must keep opening: add an `if (from < n)` block, never edit an old one. */
const VERSION = 1;

/** Where a site's state lives in `values`. */
export const siteKey = (site: Site) => `site:${site}`;

let opening: Promise<Db> | null = null;

export function getDb(): Promise<Db> {
  if (opening) return opening;
  const forget = () => {
    opening = null;
  };
  opening = openDB<Schema>(NAME, VERSION, {
    upgrade(db, from) {
      if (from < 1) {
        const items = db.createObjectStore('items', { keyPath: 'id' });
        items.createIndex('due', ['site', 'nextPollAt']);
        const history = db.createObjectStore('history', { autoIncrement: true });
        history.createIndex('item', ['itemId', 'recordedAt']);
        history.createIndex('recordedAt', 'recordedAt');
        db.createObjectStore('alerts', { keyPath: 'id' }).createIndex('item', 'itemId');
        db.createObjectStore('values');
      }
    },
    // An updated extension is waiting on this old page: let go, or it hangs.
    blocking(_current, _next, event) {
      (event.target as IDBDatabase).close();
      forget();
    },
    terminated: forget,
  });
  opening.catch(forget); // so the next call tries again
  return opening;
}

/**
 * Run `work` as one all-or-nothing change. The explicit abort matters: when a
 * value can't be stored, the browser throws but still commits everything before
 * it. Inside `work`, await only database calls, or the browser commits early.
 */
export async function change<Names extends StoreNames<Schema>[], T>(
  stores: [...Names],
  work: (tx: IDBPTransaction<Schema, Names, 'readwrite'>) => Promise<T>,
): Promise<T> {
  const tx = (await getDb()).transaction(stores, 'readwrite');
  try {
    const result = await work(tx);
    await tx.done;
    return result;
  } catch (e) {
    try {
      tx.abort();
    } catch {
      // already aborted by the error itself
    }
    await tx.done.catch(() => {});
    throw e;
  }
}

/** Close the connection (tests, and before replacing all data). */
export async function closeDb(): Promise<void> {
  const db = await opening?.catch(() => null);
  opening = null;
  db?.close();
}

// IndexedDB doesn't tell other pages about changes, so writers announce them.
type Topic = 'items' | 'settings' | 'sites';
const CHANNEL = 'auction-tracker';

/** Call only after the transaction is done, or listeners read the old data. */
export function announce(topic: Topic): void {
  // A channel never hears itself, so use a fresh one: this page may be listening too.
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(topic);
  channel.close();
}

/** Runs `load` now and after every change to `topic`, handing over the newest result. */
export function watch<T>(
  topic: Topic,
  load: () => Promise<T>,
  onValue: (value: T) => void,
  onError: (error: Error) => void = (e) => console.error('[storage]', e),
): () => void {
  let latest = 0;
  let stopped = false;
  const refresh = async () => {
    const mine = ++latest;
    try {
      const value = await load();
      if (!stopped && mine === latest) onValue(value);
    } catch (e) {
      if (!stopped && mine === latest) onError(e instanceof Error ? e : new Error(String(e)));
    }
  };
  // Listen before the first load, so a change in between isn't missed.
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event) => {
    if (event.data === topic) void refresh();
  };
  void refresh();
  return () => {
    stopped = true;
    channel.close();
  };
}
