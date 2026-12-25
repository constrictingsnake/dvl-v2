import { mergeVariants, normalizeEbayApi, type EbayApiItem } from '@dvl/adapters/ebay/normalizeApi';
import type { PollResult } from '../poll/outcome';
import { RunError, type ListingSource } from '../poll/source';

const API = 'https://api.ebay.com';
const REQUEST_TIMEOUT_MS = 10_000;
/** Re-mint this long before the token's real expiry. */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** What one listing lookup produced. */
export type ListingResult =
  | { kind: 'ok'; item: EbayApiItem }
  /** Removed or long ended — stop polling. */
  | { kind: 'not_found' }
  /** Seller is mid-revision; retry shortly, not counted as an error. */
  | { kind: 'transient' }
  | { kind: 'failed'; message: string; noAnswer?: true };

/** Credentials or quota problem. */
export class EbayRunError extends RunError {
  constructor(
    message: string,
    override readonly badKeys = false,
  ) {
    super(message);
  }
}

export interface EbayClient {
  /** Look one listing up by its /itm/ number. `calls` is the quota it used. */
  getListing(legacyId: string): Promise<{ result: ListingResult; calls: number }>;
}

interface EbayError {
  errorId?: number;
  message?: string;
}

/** "Legacy id is invalid, use the item group": a listing with size/color options. */
const HAS_OPTIONS = 11006;

function resultForError(error: EbayError | undefined, fallback: string): ListingResult {
  switch (error?.errorId) {
    case 11001: // unknown RESTful id
    case 11002: // unknown item group
    case 11003: // unknown legacy id
      return { kind: 'not_found' };
    case 11004:
    case 11008:
      return { kind: 'transient' };
    default:
      return {
        kind: 'failed',
        message: error?.errorId ? `eBay ${error.errorId}: ${error.message ?? ''}` : fallback,
      };
  }
}

export interface EbayToken {
  value: string;
  expiresAt: number;
}

export function createEbayClient(options: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  now?: () => number;
  /**
   * Where the token outlives this client. Chrome restarts the worker all the
   * time, and eBay allows only 1,000 new tokens a day.
   */
  tokens?: { get(): Promise<EbayToken | null>; set(token: EbayToken): Promise<void> };
}): EbayClient {
  const { clientId, clientSecret, fetch: doFetch = fetch, now = Date.now, tokens } = options;
  let token: EbayToken | null | undefined; // undefined = not loaded yet

  async function getToken(): Promise<string> {
    if (token === undefined) token = (await tokens?.get()) ?? null;
    if (token && token.expiresAt > now()) return token.value;
    let res: Response;
    try {
      res = await doFetch(`${API}/identity/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          scope: 'https://api.ebay.com/oauth/api_scope',
        }),
        credentials: 'omit',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new EbayRunError(`token request failed: ${String(error)}`);
    }
    if (!res.ok) {
      const badKeys = res.status === 400 || res.status === 401;
      throw new EbayRunError(`token request failed: HTTP ${res.status}`, badKeys);
    }
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token || !body.expires_in) throw new EbayRunError('malformed token response');
    token = {
      value: body.access_token,
      expiresAt: now() + body.expires_in * 1000 - TOKEN_MARGIN_MS,
    };
    await tokens?.set(token);
    return token.value;
  }

  /** GET a Browse path. Returns a message instead of a body on a bad response. */
  async function get(path: string): Promise<{ status: number; body: unknown } | string> {
    for (let attempt = 0; ; attempt++) {
      const bearer = await getToken();
      let status: number;
      let body: unknown;
      try {
        const res = await doFetch(`${API}/buy/browse/v1${path}`, {
          headers: { Authorization: `Bearer ${bearer}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
          credentials: 'omit',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        status = res.status;
        body = await res.json().catch(() => null);
      } catch (error) {
        return `request failed: ${String(error)}`;
      }
      if (status === 401 && attempt === 0) {
        token = null; // revoked early — re-mint once
        continue;
      }
      if (status === 401 || status === 403 || status === 429) {
        throw new EbayRunError(`eBay refused the request: HTTP ${status}`, status !== 429);
      }
      return { status, body };
    }
  }

  return {
    async getListing(legacyId) {
      const id = encodeURIComponent(legacyId);
      const res = await get(`/item/get_item_by_legacy_id?legacy_item_id=${id}`);
      if (typeof res === 'string') {
        return { result: { kind: 'failed', message: res, noAnswer: true }, calls: 1 };
      }
      if (res.status === 200 && res.body) {
        return { result: { kind: 'ok', item: res.body as EbayApiItem }, calls: 1 };
      }
      const error = firstError(res.body);
      if (error?.errorId !== HAS_OPTIONS) {
        return { result: resultForError(error, `HTTP ${res.status}`), calls: 1 };
      }

      const group = await get(`/item/get_items_by_item_group?item_group_id=${id}`);
      if (typeof group === 'string') {
        return { result: { kind: 'failed', message: group, noAnswer: true }, calls: 2 };
      }
      const variants = (group.body as { items?: EbayApiItem[] } | null)?.items ?? [];
      const result: ListingResult =
        group.status === 200 && variants.length > 0
          ? { kind: 'ok', item: mergeVariants(variants) }
          : resultForError(firstError(group.body), `item group: HTTP ${group.status}`);
      return { result, calls: 2 };
    },
  };
}

/** A response we can't parse counts as 'failed'. */
export function parseResult(result: ListingResult, askedAt: number): PollResult {
  if (result.kind !== 'ok') return result;
  try {
    return { kind: 'ok', data: normalizeEbayApi(result.item, askedAt) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'failed', message, unreadable: true };
  }
}

export const ebaySource = (client: EbayClient): ListingSource => ({
  async getListing(id, askedAt) {
    const { result, calls } = await client.getListing(id);
    return { result: parseResult(result, askedAt), calls };
  },
});

const firstError = (body: unknown) => (body as { errors?: EbayError[] } | null)?.errors?.[0];
