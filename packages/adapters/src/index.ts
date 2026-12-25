// Which listing a link points at, and how a save is detected. Reading listing
// data has its own entry points (ebay/normalizeApi, yahoo/normalize).
export { listingFromUrl, type ListingRef } from './sites';
export { itemDocId } from './itemDocId';
export { ebayListingIdFromUrl, canonicalEbayUrl } from './ebay/identity';
export { EBAY_WATCH_BUTTON } from './ebay/trigger';
export type { ItemData, ListingType, Site } from './types';
