import type { ItemData } from '@dvl/firebase/types';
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
function pageSource(
  pageUrl: (id: string) => string,
  parse: (html: string) => ItemData,
  doFetch: typeof fetch,
): ListingSource {
  async function read(id: string): Promise<PollResult> {
    let status: number;
    let html: string;
    try {
      const res = await doFetch(pageUrl(id), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      status = res.status;
      html = await res.text();
    } catch (error) {
      return { kind: 'failed', message: `request failed: ${String(error)}` };
    }
    if (status === 404 || status === 410) return { kind: 'not_found' };
    if (status === 401 || status === 403 || status === 429) {
      throw new RunError(`Yahoo refused the request: HTTP ${status}`);
    }
    if (status !== 200) return { kind: 'failed', message: `HTTP ${status}` };
    try {
      return { kind: 'ok', data: parse(html) };
    } catch (error) {
      return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
  }
  return { getListing: async (id) => ({ result: await read(id), calls: 1 }) };
}

export const yahooAuctionSource = (doFetch: typeof fetch = fetch) =>
  pageSource(
    (id) => `https://auctions.yahoo.co.jp/jp/auction/${id}`,
    (html) => normalizeYahooAuction(yahooAuctionFromHtml(html)),
    doFetch,
  );

export const yahooFleaSource = (doFetch: typeof fetch = fetch) =>
  pageSource(
    (id) => `https://paypayfleamarket.yahoo.co.jp/item/${id}`,
    (html) => normalizeYahooFlea(yahooFleaItemFromHtml(html)),
    doFetch,
  );
