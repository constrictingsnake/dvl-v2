import { createEbayClient, RunError } from '@dvl/core';
import type { EbayKeys } from './settings';

/** No listing has this number, so "not found" proves the keys work. */
const NO_SUCH_LISTING = '1';

/** Try the keys on eBay. Null if they work, otherwise what to tell the user. */
export async function ebayKeysProblem(
  keys: EbayKeys,
  doFetch: typeof fetch = fetch,
): Promise<string | null> {
  if (!keys.clientId || !keys.clientSecret) return 'Enter both keys';
  if (/(^|-)SBX-/.test(keys.clientId) || /^SBX-/.test(keys.clientSecret)) {
    return 'These are Sandbox keys. Copy the ones under Production';
  }
  // Keys are plain ASCII; anything else is a bad paste.
  if (!/^[\x21-\x7e]+$/.test(keys.clientId + keys.clientSecret)) return WRONG;
  try {
    const { result } = await createEbayClient({ ...keys, fetch: doFetch }).getListing(
      NO_SUCH_LISTING,
    );
    return result.kind === 'failed' ? NO_ANSWER : null;
  } catch (e) {
    if (!(e instanceof RunError)) return NO_ANSWER;
    if (/HTTP 429/.test(e.message)) return "eBay says these keys used up today's requests";
    if (/token request failed: HTTP 40[01]/.test(e.message)) return WRONG;
    if (/HTTP 40[13]/.test(e.message)) return "eBay accepted these keys but won't show listings";
    return NO_ANSWER;
  }
}

const WRONG =
  "eBay didn't accept these keys. Check that both were copied fully and that step 3 is done";
const NO_ANSWER = "eBay didn't answer. Try again in a minute";
