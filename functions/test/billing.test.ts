import { describe, expect, it, vi } from 'vitest';
import { disableBilling, isOverBudget } from '../src/billing';

describe('isOverBudget', () => {
  it.each([
    [{ costAmount: 10, budgetAmount: 10 }, true],
    [{ costAmount: 25.5, budgetAmount: 10 }, true],
    [{ costAmount: 9.99, budgetAmount: 10 }, false],
    // a 50% alert, and the routine messages sent all month
    [{ costAmount: 5, budgetAmount: 10, alertThresholdExceeded: 0.5 }, false],
    [{ costAmount: 0, budgetAmount: 10 }, false],
    [{ costAmount: 0, budgetAmount: 0 }, false],
    [{ costAmount: '99', budgetAmount: 10 }, false],
    [{}, false],
    [null, false],
  ])('%j -> %s', (message, expected) => expect(isOverBudget(message)).toBe(expected));
});

describe('disableBilling', () => {
  const reply = (status: number, body: unknown = {}) =>
    new Response(JSON.stringify(body), { status });
  const mock = (...replies: Response[]) =>
    vi.fn(async (_url: unknown, _init?: RequestInit) => replies.shift()!);
  const call = (f: ReturnType<typeof mock>) => disableBilling('p', 't', f as typeof fetch);

  it('detaches the billing account', async () => {
    const f = mock(reply(200, { billingEnabled: true }), reply(200));
    expect(await call(f)).toBe('disabled');
    expect(f.mock.calls[1][0]).toBe(
      'https://cloudbilling.googleapis.com/v1/projects/p/billingInfo',
    );
    expect(f.mock.calls[1][1]).toMatchObject({ method: 'PUT', body: '{"billingAccountName":""}' });
  });

  it('does nothing when billing is already off', async () => {
    const f = mock(reply(200, { billingEnabled: false }));
    expect(await call(f)).toBe('already_disabled');
    expect(f).toHaveBeenCalledOnce();
  });

  it('still tries when the status check fails, and throws if it cannot', async () => {
    expect(await call(mock(reply(500), reply(200)))).toBe('disabled');
    await expect(call(mock(reply(403), reply(403)))).rejects.toThrow('403');
  });
});
