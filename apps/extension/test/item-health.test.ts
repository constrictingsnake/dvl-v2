import { expect, it } from 'vitest';
import { formatAgo } from '../lib/formatTime';
import { itemProblem } from '../lib/itemHealth';

// Left: exactly what checks store.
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

it.each([
  [-5_000, 'just now'],
  [59_000, 'just now'],
  [5 * 60_000, '5m ago'],
  [3.5 * 3_600_000, '3h ago'],
  [50 * 3_600_000, '2d ago'],
])('%i ms ago', (ms, text) => {
  expect(formatAgo(1e12 - ms, 1e12)).toBe(text);
});
