import type { PollResult } from './outcome';

/**
 * The whole site is refusing us (credentials, quota, a block): every other call
 * would fail the same way, so that site's run stops and no item is blamed.
 */
export class RunError extends Error {
  /** The site turned down the user's own keys: only they can fix that. */
  readonly badKeys: boolean = false;
}

/** Where one site's listings come from. */
export interface ListingSource {
  /** `calls` is how many requests the lookup used. Throws RunError when refused. */
  getListing(id: string, askedAt: number): Promise<{ result: PollResult; calls: number }>;
}
