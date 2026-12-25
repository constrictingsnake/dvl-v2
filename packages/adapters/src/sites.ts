import type { Site } from '@dvl/firebase/types';
import { canonicalEbayUrl, ebayListingIdFromUrl } from './ebay/identity';

/** One listing, however it was linked to. */
export interface ListingRef {
  site: Site;
  id: string;
  /** The address we store and open. */
  url: string;
}

const AUCTION_ID = /^[a-z]?\d{8,11}$/;
const FLEA_ID = /^z\d{6,12}$/;

const yahooAuction = (id: string): ListingRef | null =>
  AUCTION_ID.test(id)
    ? { site: 'yahoo', id, url: `https://auctions.yahoo.co.jp/jp/auction/${id}` }
    : null;

/**
 * Yahoo's flea market also shows auctions, under their auction id (digits only).
 * Those are the same listing, so they're tracked as the auction. Its own
 * listings are z + digits and don't exist on the auction site. An auction id can
 * start with z too, so only links from the flea market may use this.
 */
const yahooFlea = (id: string): ListingRef | null =>
  FLEA_ID.test(id)
    ? { site: 'yahoo_flea', id, url: `https://paypayfleamarket.yahoo.co.jp/item/${id}` }
    : yahooAuction(id);

/**
 * Which listing a link points at, or null if it isn't one we know. Every path
 * that saves, polls or opens a listing goes through this. ZenMarket links
 * resolve to the Yahoo listing behind them; ZenMarket itself is never contacted.
 */
export function listingFromUrl(link: string): ListingRef | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  if (host === 'ebay.com' || host.endsWith('.ebay.com') || host.includes('.ebay.')) {
    const id = ebayListingIdFromUrl(link);
    return id ? { site: 'ebay', id, url: canonicalEbayUrl(id) } : null;
  }
  if (host === 'auctions.yahoo.co.jp' || host === 'page.auctions.yahoo.co.jp') {
    return yahooAuction(path.match(/^\/jp\/auction\/([^/]+)\/?$/)?.[1] ?? '');
  }
  if (host === 'paypayfleamarket.yahoo.co.jp') {
    return yahooFlea(path.match(/^\/item\/([^/]+)\/?$/)?.[1] ?? '');
  }
  if (host === 'zenmarket.jp' || host === 'www.zenmarket.jp') {
    const id = url.searchParams.get('itemCode') ?? '';
    if (/\/auction\.aspx$/i.test(path)) return yahooAuction(id);
    // product.aspx covers many shops; "JDirectItems" is their name for Yahoo.
    const shop = url.searchParams.get('shop')?.toLowerCase();
    if (/\/product\.aspx$/i.test(path) && shop === 'jdirectitemsflea') return yahooFlea(id);
  }
  return null;
}
