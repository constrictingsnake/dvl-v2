import { expect, it, vi } from 'vitest';
import { RunError } from '../src/poll/source';
import { yahooAuctionSource } from '../src/yahoo/client';

const ask = (status: number, body = '') => {
  const doFetch = vi.fn(async () => new Response(body, { status }));
  return yahooAuctionSource(doFetch).getListing('1256797253', 0);
};

const page = (detail: object) =>
  `<script id="__NEXT_DATA__">${JSON.stringify({ props: { initialState: { item: { detail } } } })}</script>`;

it('a finished auction comes as a 404 but keeps its final price', async () => {
  const item = {
    auctionId: '1256797253',
    title: 'Boots',
    price: 5000,
    initPrice: 1,
    bids: 7,
    endTime: '2026-12-25T11:57:27+09:00',
    status: 'closed',
  };
  expect((await ask(404, page({ item }))).result).toMatchObject({
    kind: 'ok',
    data: { ended: true, currentPrice: 5000, bidCount: 7 },
  });
});

it('a missing listing is not found', async () => {
  expect(await ask(404, page({ error: { status: 404 } }))).toEqual({
    result: { kind: 'not_found' },
    calls: 1,
  });
});

it.each([403, 429])('HTTP %i stops the run instead of blaming the item', async (status) => {
  await expect(ask(status)).rejects.toThrow(RunError);
});

it.each([
  [500, ''],
  [404, '<html>some other page</html>'],
  [200, page({})],
  [200, '<html>captcha</html>'],
])('HTTP %i with a useless page is a failure', async (status, body) => {
  const { result } = await ask(status, body);
  // Only an answer we couldn't make sense of hints at a redesign; an outage doesn't.
  expect(result).toMatchObject({ kind: 'failed' });
  expect('unreadable' in result).toBe(status !== 500);
});
