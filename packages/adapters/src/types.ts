/** 'yahoo' is Yahoo! Japan Auctions, 'yahoo_flea' its flea market. */
export type Site = 'ebay' | 'yahoo' | 'yahoo_flea';

/** 'bin' is a fixed price, 'auction_bin' an auction you can also buy outright. */
export type ListingType = 'auction' | 'bin' | 'auction_bin';

/** One listing as a site describes it. Money is in the currency's smallest unit. */
export interface ItemData {
  url: string;
  site: Site;
  listingType: ListingType;
  title: string;
  imageUrl: string | null;
  currency: string; // ISO 4217
  currentPrice: number;
  buyItNowPrice: number | null;
  bidCount: number | null; // null when it isn't an auction
  endTimeMs: number | null; // null if no end
  ended: boolean;
  bidStatus: null; // only the Firebase version stores this; goes away with it
}
