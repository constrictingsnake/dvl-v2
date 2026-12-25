import { expect, it } from 'vitest';
import { listingFromUrl } from '../src/sites';

const auction = (id: string) => ({
  site: 'yahoo',
  id,
  url: `https://auctions.yahoo.co.jp/jp/auction/${id}`,
});
const flea = (id: string) => ({
  site: 'yahoo_flea',
  id,
  url: `https://paypayfleamarket.yahoo.co.jp/item/${id}`,
});

it.each([
  ['https://auctions.yahoo.co.jp/jp/auction/o1256928657?x=1', auction('o1256928657')],
  ['https://page.auctions.yahoo.co.jp/jp/auction/1256797253', auction('1256797253')],
  // z can start an auction id too, so the site it came from decides
  ['https://auctions.yahoo.co.jp/jp/auction/z755382954', auction('z755382954')],
  ['https://paypayfleamarket.yahoo.co.jp/item/z755382954', flea('z755382954')],
  ['https://paypayfleamarket.yahoo.co.jp/item/1235846907', auction('1235846907')],
  // a real link from the user, minus its session id
  [
    'https://zenmarket.jp/product.aspx?shop=jdirectitemsflea&itemCode=1235846907&q=3ds&p=1&pos=11',
    auction('1235846907'),
  ],
  [
    'https://zenmarket.jp/en/product.aspx?shop=jdirectitemsflea&itemCode=z755382954',
    flea('z755382954'),
  ],
  ['https://zenmarket.jp/en/auction.aspx?itemCode=o1256928657', auction('o1256928657')],
  [
    'https://www.ebay.com/itm/some-boots/358792978410?hash=1',
    { site: 'ebay', id: '358792978410', url: 'https://www.ebay.com/itm/358792978410' },
  ],
])('%s', (link, expected) => {
  expect(listingFromUrl(link)).toEqual(expected);
});

it.each([
  'nope',
  'https://www.ebay.com/sch/i.html?_nkw=boots',
  'https://auctions.yahoo.co.jp/search/search?p=3ds',
  'https://auctions.yahoo.co.jp/jp/auction/../../etc',
  'https://zenmarket.jp/product.aspx?shop=mercari&itemCode=m123456789',
  'https://zenmarket.jp/product.aspx?shop=jdirectitemsflea',
  'https://evil.test/zenmarket.jp/auction.aspx?itemCode=1256797253',
  'https://notzenmarket.jp/auction.aspx?itemCode=1256797253',
])('ignores %s', (link) => {
  expect(listingFromUrl(link)).toBeNull();
});
