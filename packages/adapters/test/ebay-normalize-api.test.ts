import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ItemData } from '@dvl/firebase';
import { mergeVariants, normalizeEbayApi, type EbayApiItem } from '../src/ebay/normalizeApi';

// Captured production responses (functions/scripts/fetch-fixture.mjs).
function fixture<T = EbayApiItem>(name: string) {
  const url = new URL(`../fixtures/ebay-api-${name}.json`, import.meta.url);
  const { capturedAt, body } = JSON.parse(readFileSync(url, 'utf8'));
  return { body: body as T, at: Date.parse(capturedAt) };
}

describe('normalizeEbayApi (captured responses)', () => {
  const parse = (name: string) => {
    const { body, at } = fixture(name);
    return normalizeEbayApi(body, at);
  };

  it('auction', () => {
    expect(parse('auction')).toEqual<ItemData>({
      url: 'https://www.ebay.com/itm/840237886186',
      site: 'ebay',
      listingType: 'auction',
      title: 'Frye Brown Leather Lace-Up Ankle Boots Round Toe Rubber Outsole US 10 M',
      imageUrl: 'https://i.ebayimg.com/images/g/WSAAAeSwLJ1rKIcO/s-l1600.jpg',
      currency: 'USD',
      currentPrice: 3950,
      buyItNowPrice: null,
      bidCount: 9,
      endTimeMs: Date.parse('2026-12-28T01:53:31.000Z'),
      ended: false,
      bidStatus: null,
    });
  });

  it('auction with Buy It Now and no bids yet', () => {
    expect(parse('auction-bin')).toEqual<ItemData>({
      url: 'https://www.ebay.com/itm/900178891791',
      site: 'ebay',
      listingType: 'auction_bin',
      title: 'Rare 2015 Dr. Martens Museum Collection – 1460 Pascal "A Rake’s Progress" (Willi',
      imageUrl: 'https://i.ebayimg.com/images/g/HgQAAeSwFhhrJMxq/s-l1600.jpg',
      currency: 'USD',
      currentPrice: 10000,
      buyItNowPrice: 22500,
      bidCount: 0,
      endTimeMs: Date.parse('2026-12-25T06:07:42.000Z'),
      ended: false,
      bidStatus: null,
    });
  });

  it('Buy It Now', () => {
    expect(parse('bin')).toEqual<ItemData>({
      url: 'https://www.ebay.com/itm/920275647988',
      site: 'ebay',
      listingType: 'bin',
      title: "Men's Size S Black Multicolor Graphic Print Crew Neck Short Sleeve T-Shirt",
      imageUrl: 'https://i.ebayimg.com/images/g/vfQAAeSwivVrJ7de/s-l1600.jpg',
      currency: 'USD',
      currentPrice: 500,
      buyItNowPrice: 500,
      bidCount: null,
      endTimeMs: null,
      ended: false,
      bidStatus: null,
    });
  });

  it('auction that closed two minutes earlier, with its final price', () => {
    expect(parse('ended')).toEqual<ItemData>({
      url: 'https://www.ebay.com/itm/327513252755',
      site: 'ebay',
      listingType: 'auction',
      title: "Ariat 'Brown' Leather Legend Square Toe Cowboy Boots - Women's Size 9C",
      imageUrl: 'https://i.ebayimg.com/images/g/cR0AAeSwPvVrJDxF/s-l1600.jpg',
      currency: 'USD',
      currentPrice: 3100,
      buyItNowPrice: null,
      bidCount: 7,
      endTimeMs: Date.parse('2026-12-25T01:04:00.000Z'),
      ended: true,
      bidStatus: null,
    });
  });

  it('listing with size/color options', () => {
    const { body, at } = fixture<{ items: EbayApiItem[] }>('options');
    expect(normalizeEbayApi(mergeVariants(body.items), at)).toEqual<ItemData>({
      url: 'https://www.ebay.com/itm/287811453904',
      site: 'ebay',
      listingType: 'bin',
      title: "WeKnot DaSame Men's T-Shirt",
      imageUrl: 'https://i.ebayimg.com/images/g/Z5cAAeSwX-ZrKj8O/s-l1600.jpg',
      currency: 'USD',
      currentPrice: 2499,
      buyItNowPrice: 2499,
      bidCount: null,
      endTimeMs: null,
      ended: false,
      bidStatus: null,
    });
    const soldOut = body.items.filter(
      (v) => v.estimatedAvailabilities?.[0].estimatedAvailabilityStatus === 'OUT_OF_STOCK',
    );
    expect(normalizeEbayApi(mergeVariants(soldOut), at).ended).toBe(true);
  });
});

// Hand-written cases for shapes we haven't caught in the wild.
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

describe('normalizeEbayApi (edge cases)', () => {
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
