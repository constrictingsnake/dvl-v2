import { describe, expect, it } from 'vitest';
import { CIRCUIT_BREAKER } from '../src/limits';
import { nextPollMs, retryMs } from '../src/poll/schedule';
import { HOUR, MINUTE, NOW } from './fixtures';

describe('nextPollMs', () => {
  it.each([
    ['no end time', null, 6 * HOUR],
    ['exactly 24 h left', 24 * HOUR, 6 * HOUR],
    ['just under 24 h', 24 * HOUR - 1, 15 * MINUTE],
    ['exactly 1 h', HOUR, 15 * MINUTE],
    ['just under 1 h', HOUR - 1, 2 * MINUTE],
    ['exactly 10 min', 10 * MINUTE, 2 * MINUTE],
    ['just under 10 min', 10 * MINUTE - 1, MINUTE],
    ['closing in 45 s: poll 30 s after close', 45_000, 75_000],
    ['closing in 5 s: still respects the 1 min floor', 5_000, MINUTE],
    ['already past the end', -HOUR, MINUTE],
  ])('%s', (_name, remaining, wait) => {
    const end = remaining === null ? null : NOW + remaining;
    expect(nextPollMs(NOW, end) - NOW).toBe(wait);
  });

  it.each([
    ['stops a minute before the reminder', 3 * 24 * HOUR, 71 * 60, HOUR - MINUTE],
    ['ignores a reminder further away than the normal check', 3 * 24 * HOUR, 60, 6 * HOUR],
    ['ignores a reminder already passed', 5 * MINUTE, 10, MINUTE],
    ['keeps the 1 min floor', 30 * MINUTE, 28, MINUTE],
  ])('reminder: %s', (_name, remaining, minutes, wait) => {
    expect(nextPollMs(NOW, NOW + remaining, minutes) - NOW).toBe(wait);
  });

  it('stays under the daily per-item ceiling through the final 24 hours', () => {
    const end = NOW + 24 * HOUR - 1;
    let polls = 0;
    for (let t = NOW; t < end; t = nextPollMs(t, end)) polls++;
    expect(polls).toBeGreaterThan(100);
    expect(polls).toBeLessThan(CIRCUIT_BREAKER.maxPollsPerItemPerDay);
  });
});

it('retryMs doubles from 1 minute up to 1 hour', () => {
  const waits = [1, 2, 3, 6, 7, 50].map((n) => (retryMs(NOW, n) - NOW) / MINUTE);
  expect(waits).toEqual([1, 2, 4, 32, 60, 60]);
});
