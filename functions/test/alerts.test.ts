import { describe, expect, it } from 'vitest';
import type { Item, NotificationPrefs, NotificationState } from '@dvl/firebase/types';
import { planAlerts } from '../src/poll/alerts';
import { HOUR, item, MINUTE, NOW, ts } from './fixtures';

function plan(
  notify: Partial<NotificationPrefs>,
  overrides: Partial<Item> = {},
  sent: Partial<NotificationState> = {},
) {
  const base = item();
  const { alerts, state } = planAlerts(
    {
      ...base,
      notify: { ...base.notify, onOutbid: false, ...notify },
      notificationState: { ...base.notificationState, ...sent },
      ...overrides,
    },
    NOW,
  );
  return { types: alerts.map((a) => a.type), alerts, state };
}
const ends = (ms: number) => ({ endTime: ts(NOW + ms) });

describe('ending soon', () => {
  it.each([
    ['11 min left: due, a minute early', 11 * MINUTE, ['ending_soon']],
    ['just over 11 min', 11 * MINUTE + 1, []],
    ['1 min left', MINUTE, ['ending_soon']],
    ['already over', 0, []],
  ])('10 min reminder, %s', (_name, left, expected) => {
    expect(plan({ minutesBefore: 10 }, ends(left)).types).toEqual(expected);
  });

  it('sends once, and again only if the end moves out of the window', () => {
    const sent = { endingSoonSentAt: ts(NOW - MINUTE) };
    expect(plan({ minutesBefore: 10 }, ends(5 * MINUTE), sent)).toMatchObject({
      types: [],
      state: null,
    });
    const moved = plan({ minutesBefore: 10 }, ends(2 * HOUR), sent);
    expect(moved.types).toEqual([]);
    expect(moved.state?.endingSoonSentAt).toBeNull();
  });

  it('needs a setting and an end time', () => {
    expect(plan({ minutesBefore: null }, ends(MINUTE)).types).toEqual([]);
    expect(plan({ minutesBefore: 10 }, { endTime: null }).types).toEqual([]);
  });
});

describe('price', () => {
  it.each([
    ['above', 999, true],
    ['above', 1000, true],
    ['above', 1001, false],
    ['below', 1000, true],
    ['below', 1001, true],
    ['below', 999, false],
  ] as const)('price 1000, %s %i -> %s', (priceThresholdDirection, priceThreshold, fires) => {
    const { types } = plan({ priceThreshold, priceThresholdDirection });
    expect(types).toEqual(fires ? ['price'] : []);
  });

  it('sends once', () => {
    const notify = { priceThreshold: 500, priceThresholdDirection: 'above' } as const;
    expect(plan(notify, {}, { priceThresholdSentAt: ts(NOW) }).types).toEqual([]);
  });

  it('stays useful for a day when the listing has no end', () => {
    const notify = { priceThreshold: 1000, priceThresholdDirection: 'below' } as const;
    const { alerts } = plan(notify, { endTime: null });
    expect(alerts[0].relevantUntil).toEqual(ts(NOW + 24 * HOUR));
  });
});

describe('outbid', () => {
  it.each([
    [999, ['outbid']],
    [1000, []], // a tie: can't tell who holds it
    [null, []],
    [undefined, []], // items from before maxBid existed
  ])('price 1000, max bid %s', (maxBid, expected) => {
    expect(plan({ onOutbid: true }, { maxBid }).types).toEqual(expected);
  });

  it('respects the switch and sends once', () => {
    expect(plan({ onOutbid: false }, { maxBid: 1 }).types).toEqual([]);
    expect(plan({ onOutbid: true }, { maxBid: 1 }, { outbidNotifiedPrice: 900 }).types).toEqual([]);
  });
});

it('sends several at once and records each', () => {
  const { types, state } = plan(
    { minutesBefore: 10, priceThreshold: 900, priceThresholdDirection: 'above', onOutbid: true },
    { ...ends(5 * MINUTE), maxBid: 900 },
  );
  expect(types).toEqual(['ending_soon', 'price', 'outbid']);
  expect(state).toEqual({
    endingSoonSentAt: ts(NOW),
    priceThresholdSentAt: ts(NOW),
    outbidNotifiedPrice: 1000,
  });
});

it.each([
  ['ended', { status: 'ended' }],
  ['no price', { currentPrice: null }],
  ['no settings at all', { notify: undefined, notificationState: undefined }],
])('stays quiet: %s', (_name, overrides) => {
  const all = { minutesBefore: 60, priceThreshold: 1, onOutbid: true };
  const bad = { ...ends(MINUTE), maxBid: 1, ...overrides } as unknown as Partial<Item>;
  expect(plan(all, bad)).toMatchObject({ types: [], state: null });
});
