import type { ItemData } from '@dvl/firebase/types';

// Yahoo pages carry their data as JSON in a __NEXT_DATA__ script, so no
// selectors are needed. Prices are whole yen.

/** The auction fields we read. External JSON, so everything is optional. */
export interface YahooAuction {
  auctionId?: string;
  title?: string;
  img?: { image?: string }[];
  price?: number;
  initPrice?: number;
  bidorbuy?: number;
  /** Shops add tax on top; these include it. Absent for private sellers. */
  taxinPrice?: number;
  taxinBidorbuy?: number;
  bids?: number;
  endTime?: string; // ISO with offset
  status?: string;
}

export interface YahooFleaItem {
  id?: string;
  title?: string;
  images?: { url?: string }[];
  price?: number;
  status?: string;
}

/** Walk into parsed JSON; undefined as soon as a step is missing. */
const dig = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((v, key) => (v as Record<string, unknown> | null | undefined)?.[key], value);

function nextData(html: string): unknown {
  const json = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s)?.[1];
  if (!json) throw new Error('page has no data');
  return JSON.parse(json);
}

export function yahooAuctionFromHtml(html: string): YahooAuction {
  const props = dig(nextData(html), 'props');
  const path = ['initialState', 'item', 'detail', 'item'];
  const item = dig(props, 'pageProps', ...path) ?? dig(props, ...path);
  if (!item) throw new Error('page has no auction');
  return item;
}

export function yahooFleaItemFromHtml(html: string): YahooFleaItem {
  const item = dig(nextData(html), 'props', 'initialState', 'itemsState', 'items', 'item');
  if (!item) throw new Error('page has no item');
  return item;
}

function yen(value: unknown, what: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`missing ${what}`);
  return value as number;
}

/** An unknown status throws: guessing "ended" would stop tracking for good. */
function isEnded(status: string | undefined, open: string, closed: string[]): boolean {
  if (status === open) return false;
  if (status && closed.includes(status)) return true;
  throw new Error(`unknown status: ${JSON.stringify(status)}`);
}

/**
 * `ended` follows the page's status, never the clock: auctions here can extend
 * past their stated end.
 */
export function normalizeYahooAuction(item: YahooAuction): ItemData {
  if (!item.auctionId) throw new Error('missing auctionId');
  if (!item.title) throw new Error('missing title');
  const endTimeMs = Date.parse(item.endTime ?? '');
  if (Number.isNaN(endTimeMs)) throw new Error('missing endTime');

  const price = yen(item.price, 'price');
  const hasBuyNow = item.bidorbuy != null && item.bidorbuy > 0;
  // A buy-now price equal to the opening price is how a fixed price is listed.
  const isFixed = hasBuyNow && item.bidorbuy === item.initPrice;
  return {
    url: `https://auctions.yahoo.co.jp/jp/auction/${item.auctionId}`,
    site: 'yahoo',
    listingType: isFixed ? 'bin' : hasBuyNow ? 'auction_bin' : 'auction',
    title: item.title,
    imageUrl: item.img?.[0]?.image ?? null,
    currency: 'JPY',
    currentPrice: yen(item.taxinPrice ?? price, 'price'),
    buyItNowPrice: hasBuyNow ? yen(item.taxinBidorbuy ?? item.bidorbuy, 'buy-now price') : null,
    bidCount: isFixed ? null : yen(item.bids, 'bids'),
    endTimeMs,
    ended: isEnded(item.status, 'open', ['closed']),
    bidStatus: null,
  };
}

export function normalizeYahooFlea(item: YahooFleaItem): ItemData {
  if (!item.id) throw new Error('missing id');
  if (!item.title) throw new Error('missing title');
  const price = yen(item.price, 'price');
  return {
    url: `https://paypayfleamarket.yahoo.co.jp/item/${item.id}`,
    site: 'yahoo_flea',
    listingType: 'bin',
    title: item.title,
    imageUrl: item.images?.[0]?.url ?? null,
    currency: 'JPY',
    currentPrice: price,
    buyItNowPrice: price,
    bidCount: null,
    endTimeMs: null,
    ended: isEnded(item.status, 'OPEN', ['SOLD']),
    bidStatus: null,
  };
}
