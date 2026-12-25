import { describe, expect, it } from 'vitest';
import type { ItemData } from '@dvl/firebase/types';
import { parseResult } from '../src/ebay/client';
import { planClock, planItemWrite, type PollResult } from '../src/poll/outcome';
import { HOUR, item, listing, MINUTE, NOW, pending, ts } from './fixtures';

const ok = (patch: Partial<ItemData> = {}): PollResult => ({
  kind: 'ok',
  data: { ...listing, ...patch },
});
const failed: PollResult = { kind: 'failed', message: 'HTTP 500' };
const bookkeeping = { lastPolled: ts(NOW), lastReadAt: ts(NOW), nextPollAt: ts(NOW + 6 * HOUR) };

describe('planItemWrite: ok', () => {
  it('unchanged writes bookkeeping only, despite image and sub-second differences', () => {
    const result = ok({ endTimeMs: listing.endTimeMs! + 900 });
    expect(planItemWrite(item(), result, NOW)).toEqual({
      patch: bookkeeping,
      history: null,
      alerts: [],
    });
  });

  it('a price or bid change writes those fields plus history', () => {
    expect(planItemWrite(item(), ok({ currentPrice: 1500, bidCount: 2 }), NOW)).toEqual({
      patch: { ...bookkeeping, currentPrice: 1500, bidCount: 2 },
      history: { price: 1500, bidCount: 2, recordedAt: ts(NOW), expireAt: ts(NOW + 2160 * HOUR) },
      alerts: [],
    });
  });

  it('a title change alone adds no history', () => {
    const write = planItemWrite(item(), ok({ title: 'New' }), NOW);
    expect(write).toEqual({ patch: { ...bookkeeping, title: 'New' }, history: null, alerts: [] });
  });

  it('hydrates a pending item and starts its history', () => {
    const { patch, history } = planItemWrite(pending(), ok(), NOW);
    expect(patch).toEqual({
      ...bookkeeping,
      status: 'active',
      title: 'Boots',
      imageUrl: 'https://img/api.jpg',
      currentPrice: 1000,
      bidCount: 1,
      endTime: ts(listing.endTimeMs!),
    });
    expect(history?.price).toBe(1000);
  });

  it('records a starting point for a captured item even when nothing changed', () => {
    expect(planItemWrite(item({ lastPolled: null }), ok(), NOW).history?.price).toBe(1000);
  });

  it('ending stores the final price and stops polling', () => {
    const { patch, history } = planItemWrite(item(), ok({ currentPrice: 9900, ended: true }), NOW);
    expect(patch).toMatchObject({ status: 'ended', currentPrice: 9900, nextPollAt: null });
    expect(history?.price).toBe(9900);
  });

  it('clears earlier errors', () => {
    const broken = item({ status: 'stale', consecutiveErrorCount: 4, lastError: 'x' });
    expect(planItemWrite(broken, ok(), NOW).patch).toEqual({
      ...bookkeeping,
      status: 'active',
      consecutiveErrorCount: 0,
      lastError: null,
    });
  });
});

describe('planItemWrite: problems', () => {
  it('not_found ends a known listing but flags one never seen', () => {
    const gone: PollResult = { kind: 'not_found' };
    expect(planItemWrite(item(), gone, NOW).patch).toMatchObject({
      status: 'ended',
      nextPollAt: null,
    });
    expect(planItemWrite(pending(), gone, NOW).patch).toMatchObject({
      status: 'error',
      lastError: 'listing not found',
      nextPollAt: null,
    });
  });

  it('transient retries in 5 minutes with no error bump', () => {
    expect(planItemWrite(item(), { kind: 'transient' }, NOW).patch).toEqual({
      lastPolled: ts(NOW),
      nextPollAt: ts(NOW + 5 * MINUTE),
    });
  });

  it.each([
    [0, 1, undefined, MINUTE],
    [1, 2, undefined, 2 * MINUTE],
    [2, 3, 'stale', 4 * MINUTE],
    [8, 9, 'stale', HOUR],
    [9, 10, 'error', null],
  ])('failure after %i earlier ones', (before, count, status, wait) => {
    const { patch } = planItemWrite(item({ consecutiveErrorCount: before }), failed, NOW);
    expect(patch).not.toHaveProperty('lastReadAt');
    expect(patch.consecutiveErrorCount).toBe(count);
    expect(patch.status).toBe(status);
    expect(patch.nextPollAt).toEqual(wait === null ? null : ts(NOW + wait));
  });
});

it('never writes user-owned fields', () => {
  const owned = ['bidStatus', 'notify', 'group', 'addedVia', 'createdAt'];
  const results: PollResult[] = [
    ok({ title: 'n', currentPrice: 5, ended: true, bidStatus: 'outbid' }),
    { kind: 'not_found' },
    { kind: 'transient' },
    failed,
  ];
  for (const result of results) {
    const { patch } = planItemWrite(item(), result, NOW);
    expect(Object.keys(patch).filter((key) => owned.includes(key))).toEqual([]);
  }
});

it('a response that no longer parses is a failure, not a crash', () => {
  expect(parseResult({ kind: 'ok', item: { legacyItemId: '1' } }, NOW)).toEqual({
    kind: 'failed',
    message: 'missing title',
    unreadable: true,
  });
});

describe('planClock (sites we never fetch)', () => {
  const at = (endMs: number | null, minutesBefore: number | null = 10) =>
    item({
      endTime: endMs === null ? null : ts(endMs),
      notify: { ...item().notify, minutesBefore },
    });

  it('waits for the reminder, sends it once, then ends the item', () => {
    const end = NOW + HOUR;
    const remindAt = end - 11 * MINUTE;
    expect(planClock(at(end), NOW)).toMatchObject({
      patch: { nextPollAt: ts(remindAt) },
      alerts: [],
    });
    const due = planClock(at(end), remindAt);
    expect(due.alerts).toMatchObject([{ type: 'ending_soon' }]);
    expect(due.patch).toMatchObject({ nextPollAt: ts(end) });
    expect(planClock({ ...at(end), ...due.patch }, remindAt + MINUTE).alerts).toEqual([]);
    expect(planClock(at(end), end)).toMatchObject({
      patch: { status: 'ended', nextPollAt: null },
      alerts: [],
    });
  });

  it('without a reminder waits for the end; without an end does nothing', () => {
    expect(planClock(at(NOW + HOUR, null), NOW).patch.nextPollAt).toEqual(ts(NOW + HOUR));
    expect(planClock(at(null), NOW).patch).toEqual({ nextPollAt: null });
  });
});
