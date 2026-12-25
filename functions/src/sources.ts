import { createEbayClient, ebaySource } from './ebay/client';
import type { Sources } from './poll/run';
import { yahooAuctionSource, yahooFleaSource } from './yahoo/client';

/** Every site the poller fetches from. */
export const createSources = (ebay: { clientId: string; clientSecret: string }): Sources => ({
  ebay: ebaySource(createEbayClient(ebay)),
  yahoo: yahooAuctionSource(),
  yahoo_flea: yahooFleaSource(),
});
