import { useEffect, useState } from 'react';
import { itemDocId, listingFromUrl, type ListingRef } from '@dvl/adapters';
import { createPendingItem } from '@/lib/items';
import { useAppStore } from '@/store/useAppStore';

/**
 * Tracks the listing in the open tab. Only the tab's address is read, never the
 * page, so it also works on proxy sites that reject scripts. Hidden when the
 * address isn't a listing.
 */
export function TrackPageButton({ uid }: { uid?: string }) {
  const items = useAppStore((s) => s.items);
  const [listing, setListing] = useState<ListingRef | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => setListing(tab?.url ? listingFromUrl(tab.url) : null));
  }, []);

  if (!uid || !listing) return null;
  const tracked = items.some((item) => item.id === itemDocId(listing.site, listing.id));

  async function track() {
    setBusy(true);
    setError(null);
    try {
      await createPendingItem(uid!, listing!.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      onClick={track}
      disabled={busy || tracked}
      className="block w-full border-b border-neutral-900 px-5 py-3.5 text-left font-mono text-[11.5px] uppercase tracking-wider text-neutral-900 transition-colors enabled:hover:bg-[#efedea] disabled:text-neutral-400"
    >
      {error ?? (tracked ? 'Tracking this page' : 'Track this page')}
    </button>
  );
}
