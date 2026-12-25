import type { EbayApiItem } from '@dvl/adapters/ebay/normalizeApi';

const API = 'https://api.ebay.com';
const REQUEST_TIMEOUT_MS = 10_000;
/** Re-mint this long before the token's real expiry. */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** Ids per getItems call. To be confirmed against the live API (step 2). */
export const GET_ITEMS_BATCH_SIZE = 20;

/** What one listing lookup produced. */
export type ListingResult =
  | { kind: 'ok'; item: EbayApiItem }
  /** Removed or long ended — stop polling. */
  | { kind: 'not_found' }
  /** Seller is mid-revision; retry shortly, not counted as an error. */
  | { kind: 'transient' }
  | { kind: 'failed'; message: string };

/**
 * Credentials or quota problem: every other call would fail the same way, so
 * the run stops and no item is blamed.
 */
export class EbayRunError extends Error {}

export interface EbayClient {
  /** Look one listing up by its /itm/ number. */
  getByLegacyId(legacyId: string): Promise<ListingResult>;
  /** Look up to GET_ITEMS_BATCH_SIZE listings up by RESTful id, in one call. */
  getItems(itemIds: string[]): Promise<Map<string, ListingResult>>;
}

interface EbayError {
  errorId?: number;
  message?: string;
  parameters?: { name?: string; value?: string }[];
}

function resultForError(error: EbayError | undefined, fallback: string): ListingResult {
  switch (error?.errorId) {
    case 11001:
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

export function createEbayClient(options: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  now?: () => number;
}): EbayClient {
  const { clientId, clientSecret, fetch: doFetch = fetch, now = Date.now } = options;
  // Lives as long as the client, which the Function keeps across warm runs:
  // eBay allows only 1,000 token mints a day.
  let token: { value: string; expiresAt: number } | null = null;

  async function getToken(): Promise<string> {
    if (token && token.expiresAt > now()) return token.value;
    let res: Response;
    try {
      res = await doFetch(`${API}/identity/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          scope: 'https://api.ebay.com/oauth/api_scope',
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new EbayRunError(`token request failed: ${String(error)}`);
    }
    if (!res.ok) throw new EbayRunError(`token request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token || !body.expires_in) throw new EbayRunError('malformed token response');
    token = {
      value: body.access_token,
      expiresAt: now() + body.expires_in * 1000 - TOKEN_MARGIN_MS,
    };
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
        throw new EbayRunError(`eBay refused the request: HTTP ${status}`);
      }
      return { status, body };
    }
  }

  return {
    async getByLegacyId(legacyId) {
      const res = await get(
        `/item/get_item_by_legacy_id?legacy_item_id=${encodeURIComponent(legacyId)}`,
      );
      if (typeof res === 'string') return { kind: 'failed', message: res };
      if (res.status === 200 && res.body) return { kind: 'ok', item: res.body as EbayApiItem };
      const errors = (res.body as { errors?: EbayError[] } | null)?.errors;
      return resultForError(errors?.[0], `HTTP ${res.status}`);
    },

    async getItems(itemIds) {
      const res = await get(`/item?item_ids=${itemIds.map(encodeURIComponent).join(',')}`);
      const body = typeof res === 'string' ? null : (res.body as GetItemsBody | null);
      const found = new Map(body?.items?.map((item) => [item.itemId, item]));
      const problems = [...(body?.warnings ?? []), ...(body?.errors ?? [])];
      const fallback = typeof res === 'string' ? res : `missing from batch: HTTP ${res.status}`;

      return new Map(
        itemIds.map((id): [string, ListingResult] => {
          const item = found.get(id);
          if (item) return [id, { kind: 'ok', item }];
          // Only trust an error that names this id. An unexplained gap is
          // 'failed', never 'not_found', so a bad batch can't end live items.
          const problem = problems.find((p) => p.parameters?.some((x) => x.value === id));
          return [id, resultForError(problem, fallback)];
        }),
      );
    },
  };
}

interface GetItemsBody {
  items?: EbayApiItem[];
  warnings?: EbayError[];
  errors?: EbayError[];
}
