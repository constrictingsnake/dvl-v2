import type { Site } from './types';

/**
 * The key every item is stored under. Always make it here, so a listing can't
 * be saved twice.
 */
export function itemDocId(site: Site, listingId: string): string {
  if (!listingId) {
    throw new Error(`itemDocId: empty listingId for site '${site}'`);
  }
  return `${site}-${listingId}`;
}
