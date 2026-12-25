import { describe, expect, it, vi } from 'vitest';
import { createEbayClient, EbayRunError } from '../src/ebay/client';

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

const error = (errorId: number, value?: string) => ({
  errorId,
  message: 'm',
  parameters: value ? [{ name: 'itemId', value }] : [],
});

describe('token handling', () => {
  it('reuses the token, then re-mints before it expires', async () => {
    const t = setup(json(200, {}), json(200, {}), json(200, {}));
    await t.client.getByLegacyId('1');
    await t.client.getByLegacyId('1');
    expect(t.mints()).toBe(1);
    t.advance(7200_000 - 60_000);
    await t.client.getByLegacyId('1');
    expect(t.mints()).toBe(2);
  });

  it('re-mints once on 401 and retries with the new token', async () => {
    const t = setup(json(401, {}), json(200, { title: 'x' }));
    expect(await t.client.getByLegacyId('1')).toEqual({ kind: 'ok', item: { title: 'x' } });
    expect(t.auth()).toEqual(['Bearer t1', 'Bearer t2']);
  });

  it('gives up after a second 401', async () => {
    const t = setup(json(401, {}), json(401, {}));
    await expect(t.client.getByLegacyId('1')).rejects.toThrow(EbayRunError);
  });
});

describe('getByLegacyId', () => {
  it.each([
    [404, 11001, 'not_found'],
    [409, 11004, 'transient'],
    [409, 11008, 'transient'],
    [400, 11018, 'failed'],
  ])('HTTP %i / error %i -> %s', async (status, id, kind) => {
    const t = setup(json(status, { errors: [error(id)] }));
    expect((await t.client.getByLegacyId('1')).kind).toBe(kind);
  });

  it('treats a bare 404, a 500 and a network error as failed, not as ended', async () => {
    const t = setup(json(404, {}), new Response('oops', { status: 500 }), new Error('reset'));
    for (let i = 0; i < 3; i++) expect((await t.client.getByLegacyId('1')).kind).toBe('failed');
  });

  it.each([403, 429])('HTTP %i stops the run', async (status) => {
    await expect(setup(json(status, {})).client.getByLegacyId('1')).rejects.toThrow(EbayRunError);
  });
});

describe('getItems', () => {
  it('sorts a mixed batch per id and never guesses that a missing id ended', async () => {
    const [a, b, c] = ['v1|1|0', 'v1|2|0', 'v1|3|0'];
    const t = setup(json(200, { items: [{ itemId: a }], warnings: [error(11001, b)] }));
    const results = await t.client.getItems([a, b, c]);
    expect(t.urls()).toEqual([
      'https://api.ebay.com/buy/browse/v1/item?item_ids=v1%7C1%7C0,v1%7C2%7C0,v1%7C3%7C0',
    ]);
    expect(results.get(a)).toEqual({ kind: 'ok', item: { itemId: a } });
    expect(results.get(b)).toEqual({ kind: 'not_found' });
    expect(results.get(c)?.kind).toBe('failed');
  });

  it('fails every id when the whole call fails', async () => {
    const results = await setup(json(500, {})).client.getItems(['a', 'b']);
    expect([...results.values()].map((r) => r.kind)).toEqual(['failed', 'failed']);
  });
});
