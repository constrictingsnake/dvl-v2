import { describe, expect, it } from 'vitest';
import type { ItemData } from '@dvl/firebase';
import { normalizeEbayApi, type EbayApiItem } from '../src/ebay/normalizeApi';

// Hand-written from the documented response shape, NOT captured. Real
// production JSON replaces these in Phase 3 step 2.
const NOW = Date.parse('2026-07-20T00:00:00.000Z');
const END = '2026-07-21T01:25:35.000Z';
const usd = (value: string) => ({ value, currency: 'USD' });

const auction: EbayApiItem = {
  itemId: 'v1|358792978410|0',
  legacyItemId: '358792978410',
  title: 'Boots',
  image: { imageUrl: 'https://i.ebayimg.com/images/g/a/s-l1600.jpg' },
  price: usd('105.50'),
  currentBidPrice: usd('105.50'),
  bidCount: 3,
  itemEndDate: END,
  buyingOptions: ['AUCTION'],
};

const parsedAuction: ItemData = {
  url: 'https://www.ebay.com/itm/358792978410',
  site: 'ebay',
  listingType: 'auction',
  title: 'Boots',
  imageUrl: 'https://i.ebayimg.com/images/g/a/s-l1600.jpg',
  currency: 'USD',
  currentPrice: 10550,
  buyItNowPrice: null,
  bidCount: 3,
  endTimeMs: Date.parse(END),
  ended: false,
  bidStatus: null,
};

describe('normalizeEbayApi (documented shape)', () => {
  it('maps an auction', () => {
    expect(normalizeEbayApi(auction, NOW)).toEqual(parsedAuction);
  });

  it('keeps the bid and Buy It Now prices apart on auction+BIN', () => {
    const item = {
      ...auction,
      buyingOptions: ['AUCTION', 'FIXED_PRICE'],
      price: usd('2500.00'),
      currentBidPrice: usd('600.00'),
    };
    expect(normalizeEbayApi(item, NOW)).toEqual({
      ...parsedAuction,
      listingType: 'auction_bin',
      currentPrice: 60000,
      buyItNowPrice: 250000,
    });
  });

  it('maps a pure BIN with no bids or end time', () => {
    const item: EbayApiItem = {
      ...auction,
      buyingOptions: ['FIXED_PRICE', 'BEST_OFFER'],
      price: usd('260.0'),
      currentBidPrice: undefined,
      bidCount: undefined,
      itemEndDate: undefined,
    };
    expect(normalizeEbayApi(item, NOW)).toEqual({
      ...parsedAuction,
      listingType: 'bin',
      currentPrice: 26000,
      buyItNowPrice: 26000,
      bidCount: null,
      endTimeMs: null,
    });
  });

  it('uses the opening bid before anyone has bid, never the BIN price', () => {
    const item = {
      ...auction,
      buyingOptions: ['AUCTION', 'FIXED_PRICE'],
      price: usd('50.00'),
      currentBidPrice: undefined,
      minimumPriceToBid: usd('9.99'),
      bidCount: undefined,
    };
    expect(normalizeEbayApi(item, NOW)).toMatchObject({ currentPrice: 999, bidCount: 0 });
    expect(() => normalizeEbayApi({ ...item, minimumPriceToBid: undefined }, NOW)).toThrow(/price/);
  });

  it('marks a listing ended once its end date passes or it sells out', () => {
    expect(normalizeEbayApi(auction, Date.parse(END)).ended).toBe(true);
    expect(normalizeEbayApi(auction, Date.parse(END) - 1).ended).toBe(false);
    const sold = {
      ...auction,
      estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }],
    };
    expect(normalizeEbayApi(sold, NOW).ended).toBe(true);
  });

  it.each([
    ['title', { title: undefined }],
    ['legacyItemId', { legacyItemId: undefined }],
    ['itemEndDate', { itemEndDate: undefined }],
    ['itemEndDate', { itemEndDate: 'soon' }],
    ['buyingOptions', { buyingOptions: ['CLASSIFIED_AD'] }],
  ])('throws on bad %s rather than writing garbage', (field, patch) => {
    expect(() => normalizeEbayApi({ ...auction, ...patch }, NOW)).toThrow(field);
  });
});
