import type { ItemData } from '@dvl/adapters';
import {
  normalizeYahooAuction,
  normalizeYahooFlea,
  yahooAuctionFromHtml,
  yahooFleaItemFromHtml,
} from '@dvl/adapters/yahoo/normalize';
import type { PollResult } from '../poll/outcome';
import { RunError, type ListingSource } from '../poll/source';

const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Reads public listing pages. If Yahoo refuses, the run stops; we don't disguise
 * requests or retry around a block (CLAUDE.md, Phase 5).
 */
function pageSource<T>(
  pageUrl: (id: string) => string,
  extract: (html: string) => T | null,
  normalize: (item: T) => ItemData,
  doFetch: typeof fetch,
): ListingSource {
  async function read(id: string): Promise<PollResult> {
    let status: number;
    let html: string;
    try {
      const res = await doFetch(pageUrl(id), {
        credentials: 'omit', // the public page, never the user's own session
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = res.status;
      html = await res.text();
    } catch (error) {
      return { kind: 'failed', message: `request failed: ${String(error)}`, noAnswer: true };
    }
    if (status === 401 || status === 403 || status === 429) {
      throw new RunError(`Yahoo refused the request: HTTP ${status}`);
    }
    if (status !== 200 && status !== 404) return { kind: 'failed', message: `HTTP ${status}` };
    try {
      // A finished auction is served as a 404 that still has all its data, final
      // price included, so only a 404 without a listing means it's gone.
      const item = extract(html);
      if (item) return { kind: 'ok', data: normalize(item) };
      return status === 404
        ? { kind: 'not_found' }
        : { kind: 'failed', message: 'page has no listing', unreadable: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { kind: 'failed', message, unreadable: true };
    }
  }
  return { getListing: async (id) => ({ result: await read(id), calls: 1 }) };
}

export const yahooAuctionSource = (doFetch: typeof fetch = fetch) =>
  pageSource(
    (id) => `https://auctions.yahoo.co.jp/jp/auction/${id}`,
    yahooAuctionFromHtml,
    normalizeYahooAuction,
    doFetch,
  );

export const yahooFleaSource = (doFetch: typeof fetch = fetch) =>
  pageSource(
    (id) => `https://paypayfleamarket.yahoo.co.jp/item/${id}`,
    yahooFleaItemFromHtml,
    normalizeYahooFlea,
    doFetch,
  );
