import type { EbayToken, SiteState } from '@dvl/core';
import { announce, change, getDb, siteKey, watch } from './db';

export const REMINDER_OPTIONS = [5, 10, 15, 30, 60] as const;

export const DEFAULT_REMINDER = 'defaultReminder';
const FIRST_REMINDER = 10;

/** Minutes before the end that newly added items remind at; null = off. */
export async function readDefaultReminder(): Promise<number | null> {
  const saved = (await (await getDb()).get('values', DEFAULT_REMINDER)) as
    | number
    | null
    | undefined;
  return saved === undefined ? FIRST_REMINDER : saved;
}

export async function saveDefaultReminder(minutes: number | null): Promise<void> {
  await (await getDb()).put('values', minutes, DEFAULT_REMINDER);
  announce('settings');
}

export const subscribeToDefaultReminder = (onChange: (minutes: number | null) => void) =>
  watch('settings', readDefaultReminder, onChange);

/** The user's own eBay developer keys. They stay in this browser: never log or export them. */
export interface EbayKeys {
  clientId: string;
  clientSecret: string;
}

const EBAY_KEYS = 'ebayKeys';
const EBAY_TOKEN = 'ebayToken';

export const readEbayKeys = async () =>
  ((await (await getDb()).get('values', EBAY_KEYS)) as EbayKeys | undefined) ?? null;

export async function saveEbayKeys(keys: EbayKeys | null): Promise<void> {
  await change(['values'], async (tx) => {
    const values = tx.objectStore('values');
    if (keys) await values.put(keys, EBAY_KEYS);
    else await values.delete(EBAY_KEYS);
    await values.delete(EBAY_TOKEN); // it belongs to the old keys
    // The old keys may have got eBay paused. Today's call count stays.
    const state = (await values.get(siteKey('ebay'))) as SiteState | undefined;
    if (state)
      await values.put(
        { ...state, failures: 0, pausedUntil: 0, keysRefused: false },
        siteKey('ebay'),
      );
  });
  announce('settings');
  announce('sites');
}

export const subscribeToEbayKeys = (onChange: (keys: EbayKeys | null) => void) =>
  watch('settings', readEbayKeys, onChange);

/** eBay's login token, kept because the worker that uses it restarts all the time. */
export const ebayTokens = {
  get: async () =>
    ((await (await getDb()).get('values', EBAY_TOKEN)) as EbayToken | undefined) ?? null,
  set: async (token: EbayToken) => void (await (await getDb()).put('values', token, EBAY_TOKEN)),
};
