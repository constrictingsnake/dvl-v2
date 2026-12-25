import { expect, it, vi } from 'vitest';
import { RunError } from '../src/poll/source';
import { yahooAuctionSource } from '../src/yahoo/client';

const ask = (status: number, body = '') => {
  const doFetch = vi.fn(async () => new Response(body, { status }));
  return yahooAuctionSource(doFetch).getListing('1256797253', 0);
};

it('a missing listing is not found', async () => {
  expect(await ask(404)).toEqual({ result: { kind: 'not_found' }, calls: 1 });
});

it.each([403, 429])('HTTP %i stops the run instead of blaming the item', async (status) => {
  await expect(ask(status)).rejects.toThrow(RunError);
});

it.each([
  [500, ''],
  [200, '<html>captcha</html>'],
])('HTTP %i with a useless page is a failure', async (status, body) => {
  expect((await ask(status, body)).result.kind).toBe('failed');
});
