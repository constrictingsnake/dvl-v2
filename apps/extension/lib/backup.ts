// Export and import. The file never contains the eBay keys.
import { itemDocId, listingFromUrl } from '@dvl/adapters';
import { MAX_ITEMS, newItem, type Item, type PricePoint } from '@dvl/core';
import { announce, change, getDb } from './db';
import { DEFAULT_REMINDER, readDefaultReminder, REMINDER_OPTIONS } from './settings';

const APP = 'auction-tracker';
const VERSION = 1;

export async function exportBackup(now = Date.now()): Promise<string> {
  const defaultReminder = await readDefaultReminder();
  const tx = (await getDb()).transaction(['items', 'history']);
  const [items, points] = await Promise.all([
    tx.objectStore('items').getAll(),
    tx.objectStore('history').getAll(),
  ]);
  const history = new Map<string, PricePoint[]>();
  for (const { itemId, ...point } of points) {
    history.set(itemId, [...(history.get(itemId) ?? []), point]);
  }
  return JSON.stringify({
    app: APP,
    version: VERSION,
    exportedAt: new Date(now).toISOString(),
    defaultReminder,
    items: items.map((item) => ({ ...item, history: history.get(item.id) ?? [] })),
  });
}

export interface ImportResult {
  added: number;
  /** Already tracked: left exactly as they are. */
  kept: number;
  /** Not something we can track, or no room. */
  skipped: number;
}

/** Add a backup's items to what's here. Never changes or removes anything already tracked. */
export async function importBackup(text: string, now = Date.now()): Promise<ImportResult> {
  const file = parse(text);
  const result: ImportResult = { added: 0, kept: 0, skipped: 0 };
  await change(['items', 'history', 'values'], async (tx) => {
    const items = tx.objectStore('items');
    let room = MAX_ITEMS - (await items.count());
    for (const raw of file.items as unknown[]) {
      const item = restoreItem(raw, now);
      if (item && (await items.getKey(item.id))) {
        result.kept++;
        continue;
      }
      if (!item || room <= 0) {
        result.skipped++;
        continue;
      }
      await items.add(item);
      for (const point of restoreHistory(raw)) {
        await tx.objectStore('history').add({ ...point, itemId: item.id });
      }
      room--;
      result.added++;
    }
    const values = tx.objectStore('values');
    const reminder = file.defaultReminder as number | null;
    const known = reminder === null || (REMINDER_OPTIONS as readonly unknown[]).includes(reminder);
    if (known && (await values.getKey(DEFAULT_REMINDER)) === undefined) {
      await values.put(reminder, DEFAULT_REMINDER);
    }
  });
  announce('items');
  announce('settings');
  return result;
}

type Raw = Record<string, unknown>;

function parse(text: string): Raw & { items: unknown[] } {
  let file: Raw | null = null;
  try {
    file = JSON.parse(text) as Raw | null;
  } catch {
    // reported below
  }
  if (file?.app !== APP || !Array.isArray(file.items)) {
    throw new Error("This isn't an Auction Tracker backup");
  }
  if (typeof file.version !== 'number' || file.version > VERSION) {
    throw new Error('This backup is from a newer version. Update the extension first');
  }
  return file as Raw & { items: unknown[] };
}

const object = (v: unknown): Raw => (typeof v === 'object' && v !== null ? (v as Raw) : {});
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null);
const whole = (v: unknown) =>
  Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : null;
/** Later than this isn't a valid date. */
const time = (v: unknown) => ((whole(v) ?? Infinity) <= 8.64e15 ? (v as number) : null);
const oneOf = <T extends string>(v: unknown, options: readonly T[], otherwise: T): T =>
  options.includes(v as T) ? (v as T) : otherwise;

/** The file may be edited or damaged, so each field is checked, not copied. */
function restoreItem(value: unknown, now: number): Item | null {
  const raw = object(value);
  const listing = typeof raw.url === 'string' ? listingFromUrl(raw.url) : null;
  if (!listing) return null;
  const fresh = newItem(listing, null, now);
  const notify = object(raw.notify);
  const sent = object(raw.notificationState);
  const status = oneOf(raw.status, ['pending', 'active', 'ended', 'stale', 'error'], 'pending');
  const maxBid = whole(raw.maxBid);
  const priceThreshold = whole(notify.priceThreshold);
  const listingType = oneOf(raw.listingType, ['auction', 'bin', 'auction_bin'], fresh.listingType);
  const image = text(raw.imageUrl, 2_000);
  return {
    ...fresh,
    id: itemDocId(listing.site, listing.id),
    listingType,
    createdAt: time(raw.createdAt) ?? now,
    title: text(raw.title, 500),
    imageUrl: image?.startsWith('https://') ? image : null,
    currency: /^[A-Z]{3}$/.test(String(raw.currency)) ? String(raw.currency) : fresh.currency,
    currentPrice: whole(raw.currentPrice),
    buyItNowPrice: whole(raw.buyItNowPrice),
    bidCount: whole(raw.bidCount),
    endTime: time(raw.endTime),
    status,
    lastPolled: time(raw.lastPolled),
    lastReadAt: time(raw.lastReadAt),
    // Finished items stay finished; the rest are due, since the backup may be old.
    nextPollAt: (status === 'ended' || status === 'error') && raw.nextPollAt == null ? null : now,
    consecutiveErrorCount: whole(raw.consecutiveErrorCount) ?? 0,
    lastError: text(raw.lastError, 500),
    maxBid,
    notify: {
      onOutbid: maxBid !== null,
      minutesBefore: whole(notify.minutesBefore),
      priceThreshold,
      priceThresholdDirection:
        priceThreshold === null
          ? null
          : oneOf<'above' | 'below'>(
              notify.priceThresholdDirection,
              ['above', 'below'],
              listingType === 'bin' ? 'below' : 'above',
            ),
    },
    notificationState: {
      endingSoonSentAt: time(sent.endingSoonSentAt),
      outbidNotifiedPrice: whole(sent.outbidNotifiedPrice),
      priceThresholdSentAt: time(sent.priceThresholdSentAt),
    },
  };
}

function restoreHistory(value: unknown): PricePoint[] {
  const points = object(value).history;
  if (!Array.isArray(points)) return [];
  return points.flatMap((p) => {
    const price = whole(object(p).price);
    const recordedAt = time(object(p).recordedAt);
    if (price === null || recordedAt === null) return [];
    return [{ price, recordedAt, bidCount: whole(object(p).bidCount) }];
  });
}
