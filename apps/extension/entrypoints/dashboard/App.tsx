import { useEffect, useState } from 'react';
import { AddItemForm } from '@/components/AddItemForm';
import { DashboardToolbar } from '@/components/DashboardToolbar';
import { EbayKeysNotice } from '@/components/EbayKeysNotice';
import { ItemList } from '@/components/ItemList';
import { Settings } from '@/components/Settings';
import { useItemsSync } from '@/lib/useItemsSync';
import { useAppStore } from '@/store/useAppStore';

const SETTINGS = '#settings';

/** In the address, so the popup can link to it and the back button works. */
function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return hash;
}

/** The full page, opened from the popup: the tracked items, or the settings. */
export default function App() {
  useItemsSync();
  const count = useAppStore((s) => s.items.length);
  const inSettings = useHash() === SETTINGS;

  return (
    <div className="flex h-full w-full flex-col bg-neutral-50 font-sans text-neutral-900">
      <header className="flex flex-none items-end justify-between border-b-2 border-neutral-900 px-10 py-8">
        <h1 className="font-display text-4xl leading-none">DVL</h1>
        <div className="flex gap-6 font-mono text-[10px] uppercase tracking-wider text-neutral-900">
          <span>
            {count} {count === 1 ? 'lot' : 'lots'} tracked
          </span>
          <a href={inSettings ? '#' : SETTINGS} className="text-neutral-400 hover:text-neutral-900">
            {inSettings ? 'Back to list' : 'Settings'}
          </a>
        </div>
      </header>

      {inSettings ? (
        <main className="min-h-0 flex-1 overflow-y-auto">
          <Settings />
        </main>
      ) : (
        <>
          <div className="flex-none border-b-2 border-neutral-900 px-10 py-5">
            <AddItemForm />
          </div>

          <EbayKeysNotice className="flex-none border-b-2 border-neutral-900 px-10 py-3" />

          <div className="flex-none border-b-2 border-neutral-900 px-10 py-5">
            <DashboardToolbar />
          </div>

          <main className="min-h-0 flex-1 overflow-y-auto px-10 py-8">
            <ItemList />
          </main>
        </>
      )}
    </div>
  );
}
