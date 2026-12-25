import { EbayKeysNotice } from '@/components/EbayKeysNotice';
import { TrackPageButton } from '@/components/TrackPageButton';
import { useAppStore } from '@/store/useAppStore';
import { useItemsSync } from '@/lib/useItemsSync';

/** The toolbar window, 288px wide (w-72). */
export default function App() {
  useItemsSync();
  const count = useAppStore((s) => s.items.length);
  const status = useAppStore((s) => s.status);
  const error = useAppStore((s) => s.error);

  const openDashboard = () =>
    browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html') });

  return (
    <div className="w-72 border-2 border-neutral-900 bg-neutral-50 font-sans text-neutral-900">
      <header className="border-b-2 border-neutral-900 px-5 py-[18px]">
        <h1 className="font-display text-[32px] leading-[0.9]">DVL</h1>
        <p className="mt-2.5 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
          An auction tracker
        </p>
      </header>

      <div className="flex items-baseline justify-between border-b border-neutral-900 px-5 py-3">
        <span className="font-mono text-[9px] uppercase tracking-wider text-neutral-500">
          Tracking
        </span>
        <span className="font-display text-[22px] leading-none text-neutral-900">
          {status === 'ready' ? String(count).padStart(2, '0') : '–'}{' '}
          <span className="font-mono text-[10px] tracking-wider text-neutral-400">LOTS</span>
        </span>
      </div>

      <button
        onClick={openDashboard}
        className="flex w-full items-center justify-between bg-brand px-5 py-[17px] transition-colors hover:bg-neutral-900"
      >
        <span className="text-[13px] font-medium tracking-wide text-white">Open dashboard</span>
        <span className="text-[15px] text-white">→</span>
      </button>

      <TrackPageButton />
      <EbayKeysNotice className="border-t border-neutral-900 px-5 py-3.5 leading-relaxed" />

      {error && (
        <p className="border-t border-neutral-900 px-5 py-3.5 font-mono text-[10px] text-neutral-900">
          Could not open your saved items: {error}
        </p>
      )}
    </div>
  );
}
