import { describe, expect, it, vi } from 'vitest';
import { createEbayClient, EbayRunError, type EbayToken } from '../src/ebay/client';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const isToken = (url: string) => url.includes('/oauth2/token');

/** Client whose Browse calls get `responses` in order; token calls always work. */
function setup(...responses: (Response | Error)[]) {
  let time = 0;
  let mints = 0;
  const fetchMock = vi.fn(async (input: unknown, _init?: RequestInit) => {
    if (isToken(String(input))) {
      return json(200, { access_token: `t${++mints}`, expires_in: 7200 });
    }
    const next = responses.shift();
    if (!next) throw new Error('unexpected call');
    if (next instanceof Error) throw next;
    return next;
  });
  const client = createEbayClient({
    clientId: 'id',
    clientSecret: 'secret',
    fetch: fetchMock as unknown as typeof fetch,
    now: () => time,
  });
  return {
    client,
    mints: () => mints,
    urls: () => fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => !isToken(u)),
    auth: () =>
      fetchMock.mock.calls
        .filter(([url]) => !isToken(String(url)))
        .map(([, init]) => (init?.headers as Record<string, string>).Authorization),
    advance: (ms: number) => (time += ms),
  };
}

const error = (errorId: number) => ({ errorId, message: 'm' });

describe('token handling', () => {
  it('reuses the token, then re-mints before it expires', async () => {
    const t = setup(json(200, {}), json(200, {}), json(200, {}));
    await t.client.getListing('1');
    await t.client.getListing('1');
    expect(t.mints()).toBe(1);
    t.advance(7200_000 - 60_000);
    await t.client.getListing('1');
    expect(t.mints()).toBe(2);
  });

  it('re-mints once on 401 and retries with the new token', async () => {
    const t = setup(json(401, {}), json(200, { title: 'x' }));
    expect((await t.client.getListing('1')).result).toEqual({ kind: 'ok', item: { title: 'x' } });
    expect(t.auth()).toEqual(['Bearer t1', 'Bearer t2']);
  });

  it('gives up after a second 401', async () => {
    const t = setup(json(401, {}), json(401, {}));
    await expect(t.client.getListing('1')).rejects.toThrow(EbayRunError);
  });
});

describe('getListing', () => {
  it.each([
    [404, 11001, 'not_found'],
    [404, 11003, 'not_found'],
    [409, 11004, 'transient'],
    [409, 11008, 'transient'],
    [400, 11018, 'failed'],
  ])('HTTP %i / error %i -> %s', async (status, id, kind) => {
    const t = setup(json(status, { errors: [error(id)] }));
    expect((await t.client.getListing('1')).result.kind).toBe(kind);
  });

  it('treats a bare 404, a 500 and a network error as failed, not as ended', async () => {
    const t = setup(json(404, {}), new Response('oops', { status: 500 }), new Error('reset'));
    for (let i = 0; i < 3; i++) expect((await t.client.getListing('1')).result.kind).toBe('failed');
  });

  it.each([403, 429])('HTTP %i stops the run', async (status) => {
    await expect(setup(json(status, {})).client.getListing('1')).rejects.toThrow(EbayRunError);
  });
});

describe('listings with size/color options', () => {
  const variant = (value: string, status = 'IN_STOCK') => ({
    legacyItemId: '1',
    title: 'Shirt, red',
    price: { value, currency: 'USD' },
    estimatedAvailabilities: [{ estimatedAvailabilityStatus: status }],
    primaryItemGroup: { itemGroupTitle: 'Shirt' },
  });

  it('falls back to the item group and uses the cheapest variant in stock', async () => {
    const items = [variant('9.00'), variant('5.00', 'OUT_OF_STOCK'), variant('7.00')];
    const t = setup(json(400, { errors: [error(11006)] }), json(200, { items }));
    const { result, calls } = await t.client.getListing('1');
    expect(calls).toBe(2);
    expect(result).toMatchObject({
      kind: 'ok',
      item: { title: 'Shirt', price: { value: '7.00' } },
    });
    expect(t.urls()[1]).toContain('get_items_by_item_group?item_group_id=1');
  });

  it('reports a missing group as not found and an empty one as failed', async () => {
    const first = () => json(400, { errors: [error(11006)] });
    const gone = setup(first(), json(404, { errors: [error(11002)] }));
    expect((await gone.client.getListing('1')).result.kind).toBe('not_found');
    const empty = setup(first(), json(200, { items: [] }));
    expect((await empty.client.getListing('1')).result.kind).toBe('failed');
  });
});

it('keeps the token across worker restarts, and replaces a revoked one', async () => {
  let saved: EbayToken | null = null;
  const tokens = {
    get: async () => saved,
    set: async (token: EbayToken) => void (saved = token),
  };
  const calls: string[] = [];
  let revoked = false;
  const doFetch = (async (url: unknown, init?: RequestInit) => {
    if (isToken(String(url))) {
      calls.push('mint');
      return json(200, { access_token: `t${calls.length}`, expires_in: 7200 });
    }
    const { Authorization } = init?.headers as Record<string, string>;
    if (revoked && Authorization === 'Bearer t1') return json(401, {});
    calls.push(Authorization);
    return json(200, { title: 'x' });
  }) as typeof fetch;
  const look = () =>
    createEbayClient({
      clientId: 'i',
      clientSecret: 's',
      fetch: doFetch,
      now: () => 0,
      tokens,
    }).getListing('1');
  await look();
  await look();
  expect(calls).toEqual(['mint', 'Bearer t1', 'Bearer t1']);
  revoked = true;
  await look();
  await look();
  expect(calls.slice(3)).toEqual(['mint', 'Bearer t4', 'Bearer t4']);
});
