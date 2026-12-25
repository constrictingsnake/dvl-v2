import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  normalizeYahooAuction,
  normalizeYahooFlea,
  yahooAuctionFromHtml,
  yahooFleaItemFromHtml,
} from '../src/yahoo/normalize';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/yahoo-${name}.json`, import.meta.url), 'utf8'));
const page = (props: unknown) =>
  `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props })}</script></html>`;
const image = 'https://auctions.c.yimg.jp/example.jpg';

describe('auctions', () => {
  it('bidding, with shop tax included', () => {
    expect(normalizeYahooAuction(fixture('auction'))).toEqual({
      url: 'https://auctions.yahoo.co.jp/jp/auction/o1256928657',
      site: 'yahoo',
      listingType: 'auction',
      title: expect.stringContaining('ランバンオンブルー'),
      imageUrl: image,
      currency: 'JPY',
      currentPrice: 7536,
      buyItNowPrice: null,
      bidCount: 11,
      endTimeMs: Date.parse('2026-12-26T14:31:56Z'),
      ended: false,
      bidStatus: null,
    });
  });

  it('fixed price, from a shop and a private seller', () => {
    expect(normalizeYahooAuction(fixture('fixed-shop'))).toMatchObject({
      listingType: 'bin',
      currentPrice: 3000,
      buyItNowPrice: 3000,
      bidCount: null,
    });
    expect(normalizeYahooAuction(fixture('fixed'))).toMatchObject({
      url: 'https://auctions.yahoo.co.jp/jp/auction/1235846907',
      listingType: 'bin',
      currentPrice: 1180,
      buyItNowPrice: 1180,
    });
  });

  it('a higher buy-now price makes it auction + buy now', () => {
    expect(normalizeYahooAuction({ ...fixture('auction'), bidorbuy: 9000 })).toMatchObject({
      listingType: 'auction_bin',
      buyItNowPrice: 9000,
      bidCount: 11,
    });
  });

  it('finished, with its final price', () => {
    expect(normalizeYahooAuction(fixture('ended'))).toMatchObject({
      ended: true,
      listingType: 'auction_bin',
      currentPrice: 14300,
      buyItNowPrice: 55000,
      bidCount: 0,
    });
  });

  it('is open until Yahoo says otherwise, even past its end time', () => {
    const past = { ...fixture('auction'), endTime: '2020-01-01T00:00:00+09:00' };
    expect(normalizeYahooAuction(past).ended).toBe(false);
  });

  it.each(['auctionId', 'title', 'price', 'endTime', 'bids', 'status'])(
    'throws without %s',
    (field) => {
      expect(() => normalizeYahooAuction({ ...fixture('auction'), [field]: undefined })).toThrow();
    },
  );
});

it('flea market item', () => {
  expect(normalizeYahooFlea(fixture('flea'))).toEqual({
    url: 'https://paypayfleamarket.yahoo.co.jp/item/z755382954',
    site: 'yahoo_flea',
    listingType: 'bin',
    title: expect.stringContaining('3DS'),
    imageUrl: image,
    currency: 'JPY',
    currentPrice: 3200,
    buyItNowPrice: 3200,
    bidCount: null,
    endTimeMs: null,
    ended: false,
    bidStatus: null,
  });
  expect(() => normalizeYahooFlea({ ...fixture('flea'), status: 'NEW_THING' })).toThrow(/status/);
});

it('finds the listing in the page, and tells "no listing" from "not our page"', () => {
  const item = fixture('auction');
  expect(yahooAuctionFromHtml(page({ initialState: { item: { detail: { item } } } }))).toEqual(
    item,
  );
  expect(
    yahooFleaItemFromHtml(page({ initialState: { itemsState: { items: { item } } } })),
  ).toEqual(item);
  expect(() => yahooAuctionFromHtml('<html></html>')).toThrow();
  expect(yahooAuctionFromHtml(page({}))).toBeNull();
});
