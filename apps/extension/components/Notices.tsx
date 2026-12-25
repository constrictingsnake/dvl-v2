import { useEffect, useState } from 'react';
import type { Site } from '@dvl/adapters';
import { subscribeToTroubles, type SiteTrouble } from '@/lib/check-loop';
import { useAppStore } from '@/store/useAppStore';
import { useEbayKeys } from '@/lib/useEbayKeys';

const CHANGED: Record<Site, string> = {
  ebay: 'eBay may have changed how it sends listings',
  yahoo: 'Yahoo! Auctions may have changed its pages',
  yahoo_flea: 'Yahoo! Flea may have changed its pages',
};

/** What stops a whole site from updating. One band each, and only if you track anything there. */
export function Notices({ className }: { className: string }) {
  const keys = useEbayKeys();
  const [troubles, setTroubles] = useState<SiteTrouble[]>([]);
  useEffect(() => subscribeToTroubles(setTroubles), []);
  const items = useAppStore((s) => s.items);
  const waiting = items.filter((i) => i.site === 'ebay' && i.nextPollAt !== null).length;
  const band = `block font-mono text-[10px] uppercase tracking-wider text-neutral-900 ${className}`;

  return (
    <>
      {keys === null && waiting > 0 && (
        <SettingsLink className={band} action="Add keys">
          {waiting} eBay {waiting === 1 ? 'item needs' : 'items need'} your eBay keys
        </SettingsLink>
      )}
      {troubles
        .filter(({ site }) => items.some((i) => i.site === site))
        .map(({ site, kind }) =>
          kind === 'changed' ? (
            <p key={site} className={band}>
              {CHANGED[site]} · Check for an update to this extension
            </p>
          ) : (
            keys && (
              <SettingsLink key={site} className={band} action="Check keys">
                eBay stopped accepting your keys, so eBay items aren&apos;t updating
              </SettingsLink>
            )
          ),
        )}
    </>
  );
}

function SettingsLink(props: { className: string; action: string; children: React.ReactNode }) {
  return (
    <a
      href="/dashboard.html#settings"
      // From the popup this needs a tab; in the dashboard it only changes the view.
      target={location.pathname === '/dashboard.html' ? undefined : '_blank'}
      rel="noreferrer"
      className={`${props.className} hover:bg-[#efedea]`}
    >
      {props.children} · <span className="underline underline-offset-4">{props.action}</span>
    </a>
  );
}
