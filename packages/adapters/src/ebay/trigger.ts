/**
 * The watch heart on a listing page; clicking it saves the listing. Nothing else
 * on eBay's pages is read (docs/sites.md). The button re-renders, so match
 * clicks with closest() instead of binding to the element.
 */
export const EBAY_WATCH_BUTTON = '[data-testid="x-watch-heart"]';
