import { expect, it } from 'vitest';
import type { FsTimestamp } from '@dvl/firebase';
import { formatAgo } from '../lib/formatTime';
import { itemProblem, lastUpdated } from '../lib/itemHealth';

const at = (ms: number) => ({ toMillis: () => ms }) as FsTimestamp;

// Left: exactly what the poller stores.
it.each([
  ['listing not found', 'Listing not found, stopped checking'],
  ['HTTP 500', "The site didn't respond, stopped checking"],
  ['item group: HTTP 502', "The site didn't respond, stopped checking"],
  ['request failed: TimeoutError', "The site didn't respond, stopped checking"],
  ['eBay 12000: internal', 'eBay returned an error, stopped checking'],
  ['missing price', "Couldn't read the page, stopped checking"],
  ['page has no data', "Couldn't read the page, stopped checking"],
  [null, "Couldn't read the page, stopped checking"],
])('%s', (lastError, text) => {
  expect(itemProblem({ status: 'error', lastError })).toEqual({ text, canRetry: true });
});

it('tells still trying from given up, and healthy from both', () => {
  expect(itemProblem({ status: 'stale', lastError: 'HTTP 500' })?.text).toMatch(/still trying/);
  expect(itemProblem({ status: 'active', lastError: 'HTTP 500' })).toBeNull();
  expect(itemProblem({ status: 'error', lastError: 'not a trackable listing' })?.canRetry).toBe(
    false,
  );
});

it('never calls a failed check an update', () => {
  const old = { status: 'active', lastPolled: at(5), consecutiveErrorCount: 0 } as const;
  expect(lastUpdated(old)?.toMillis()).toBe(5);
  expect(lastUpdated({ ...old, consecutiveErrorCount: 1 })).toBeNull();
  expect(lastUpdated({ ...old, consecutiveErrorCount: 1, lastReadAt: at(3) })?.toMillis()).toBe(3);
});

it.each([
  [-5_000, 'just now'],
  [59_000, 'just now'],
  [5 * 60_000, '5m ago'],
  [3.5 * 3_600_000, '3h ago'],
  [50 * 3_600_000, '2d ago'],
])('%i ms ago', (ms, text) => {
  expect(formatAgo(at(1e12 - ms), 1e12)).toBe(text);
});
