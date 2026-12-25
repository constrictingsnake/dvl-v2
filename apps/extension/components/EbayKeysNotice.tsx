import { useAppStore } from '@/store/useAppStore';
import { useEbayKeys } from '@/lib/useEbayKeys';

/** Shown while eBay items are waiting for keys; nothing checks them until then. */
export function EbayKeysNotice({ className }: { className: string }) {
  const keys = useEbayKeys();
  const waiting = useAppStore(
    (s) => s.items.filter((i) => i.site === 'ebay' && i.nextPollAt !== null).length,
  );
  if (keys !== null || waiting === 0) return null;
  return (
    <a
      href="/dashboard.html#settings"
      // From the popup this needs a tab; in the dashboard it only changes the view.
      target={location.pathname === '/dashboard.html' ? undefined : '_blank'}
      rel="noreferrer"
      className={`block font-mono text-[10px] uppercase tracking-wider text-neutral-900 hover:bg-[#efedea] ${className}`}
    >
      {waiting} eBay {waiting === 1 ? 'item needs' : 'items need'} your eBay keys ·{' '}
      <span className="underline underline-offset-4">Add keys</span>
    </a>
  );
}
