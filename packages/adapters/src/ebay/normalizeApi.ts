import type { ItemData, ListingType } from '@dvl/firebase/types';
import { canonicalEbayUrl } from './identity';
import { parseMoneyToMinorUnits } from './money';

export interface EbayMoney {
  value: string; // decimal string, e.g. "29.00"
  currency: string;
}

/**
 * The Browse API item fields we read. Everything is optional because this is
 * external JSON: normalizeEbayApi decides what is required and throws.
 */
export interface EbayApiItem {
  itemId?: string; // RESTful id, "v1|<legacy id>|0"
  legacyItemId?: string;
  title?: string;
  image?: { imageUrl?: string };
  price?: EbayMoney; // the Buy It Now price when the listing has one
  currentBidPrice?: EbayMoney; // auctions only
  minimumPriceToBid?: EbayMoney; // auctions only
  bidCount?: number; // auctions only
  itemEndDate?: string; // ISO; absent for Good-'Til-Cancelled
  buyingOptions?: string[];
  estimatedAvailabilities?: { estimatedAvailabilityStatus?: string }[];
  /** Set on one size/color variant of a listing with options. */
  primaryItemGroup?: { itemGroupTitle?: string; itemGroupImage?: { imageUrl?: string } };
}

const isSoldOut = ({ estimatedAvailabilities: list = [] }: EbayApiItem): boolean =>
  list.length > 0 && list.every((a) => a.estimatedAvailabilityStatus === 'OUT_OF_STOCK');

/**
 * Treat a listing with size/color options as one item: the cheapest variant
 * still in stock, under the listing's own title and image. Sold out only when
 * every variant is.
 */
export function mergeVariants(variants: EbayApiItem[]): EbayApiItem {
  const inStock = variants.filter((v) => !isSoldOut(v));
  const cents = (v: EbayApiItem) => (v.price ? parseMoneyToMinorUnits(v.price.value) : Infinity);
  const cheapest = (inStock.length > 0 ? inStock : variants).reduce((a, b) =>
    cents(b) < cents(a) ? b : a,
  );
  const group = cheapest.primaryItemGroup;
  return {
    ...cheapest,
    title: group?.itemGroupTitle ?? cheapest.title,
    image: group?.itemGroupImage ?? cheapest.image,
  };
}

/**
 * Map a Browse API item (the poller flavor) onto the ItemData contract. Throws
 * on missing required fields so a changed response can't write garbage.
 * bidStatus is always null: an app token can't see who the high bidder is.
 */
export function normalizeEbayApi(item: EbayApiItem, nowMs: number): ItemData {
  if (!item.legacyItemId) throw new Error('missing legacyItemId');
  if (!item.title) throw new Error('missing title');

  const options = item.buyingOptions ?? [];
  const hasAuction = options.includes('AUCTION');
  const hasBin = options.includes('FIXED_PRICE');
  if (!hasAuction && !hasBin) {
    throw new Error(`unsupported buyingOptions: ${JSON.stringify(options)}`);
  }
  let listingType: ListingType = 'auction';
  if (hasAuction && hasBin) listingType = 'auction_bin';
  else if (hasBin) listingType = 'bin';

  // Before the first bid there may be no currentBidPrice; the opening bid is
  // what the page shows. `price` is only a safe stand-in when there is no BIN,
  // since on auction+BIN it holds the Buy It Now amount.
  const current = hasAuction
    ? (item.currentBidPrice ?? item.minimumPriceToBid ?? (hasBin ? undefined : item.price))
    : item.price;
  if (!current?.value || !current.currency) throw new Error('missing price');
  if (hasBin && !item.price?.value) throw new Error('missing Buy It Now price');

  const endMs = item.itemEndDate ? Date.parse(item.itemEndDate) : null;
  if (endMs !== null && Number.isNaN(endMs)) {
    throw new Error(`unparseable itemEndDate: ${JSON.stringify(item.itemEndDate)}`);
  }
  if (hasAuction && endMs === null) throw new Error('missing itemEndDate on an auction');

  return {
    url: canonicalEbayUrl(item.legacyItemId),
    site: 'ebay',
    listingType,
    title: item.title,
    imageUrl: item.image?.imageUrl ?? null,
    currency: current.currency,
    currentPrice: parseMoneyToMinorUnits(current.value),
    buyItNowPrice: hasBin && item.price ? parseMoneyToMinorUnits(item.price.value) : null,
    bidCount: hasAuction ? (item.bidCount ?? 0) : null,
    // The DOM flavor reports no end time for pure BIN; match it so a page visit
    // and a poll don't keep overwriting each other.
    endTimeMs: hasAuction ? endMs : null,
    ended: isSoldOut(item) || (endMs !== null && endMs <= nowMs),
    bidStatus: null,
  };
}
