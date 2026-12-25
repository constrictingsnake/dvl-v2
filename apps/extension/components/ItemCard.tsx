import { lazy, Suspense, useState } from 'react';
import type { Item } from '@dvl/core';
import { AlertSettings } from '@/components/AlertSettings';
import { formatMoney } from '@/lib/formatMoney';
import { formatAgo, formatEndTime, isEndingSoon } from '@/lib/formatTime';
import { itemProblem } from '@/lib/itemHealth';
import { retryItem } from '@/lib/actions';

// Recharts is heavy, so it loads the first time someone opens a chart.
const PriceHistory = lazy(() => import('@/components/PriceHistory'));

const SITE_NAMES: Partial<Record<Item['site'], string>> = {
  yahoo: 'Yahoo! Auctions',
  yahoo_flea: 'Yahoo! Flea',
};

interface ItemCardProps {
  item: Item;
  onRemove: (itemId: string) => void;
  /** 1-based position in the visible list — renders as the "01" lot number on the swatch. */
  index?: number;
}

export function ItemCard({ item, onRemove, index }: ItemCardProps) {
  const endingSoon = isEndingSoon(item.endTime);
  const problem = itemProblem(item);
  const [open, setOpen] = useState<'alerts' | 'history' | null>(null);
  const toggle = (panel: 'alerts' | 'history') => setOpen(open === panel ? null : panel);
  const alertCount = [item.notify.minutesBefore, item.notify.priceThreshold, item.maxBid].filter(
    (setting) => setting != null,
  ).length;

  return (
    <div className="flex gap-4 border border-neutral-900 bg-neutral-50 p-5">
      <div className="relative h-16 w-16 flex-none overflow-hidden border border-neutral-900">
        {item.imageUrl ? (
          <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full bg-[repeating-linear-gradient(45deg,#171717,#171717_1px,transparent_1px,transparent_7px)]" />
        )}
        {index != null && (
          <span className="absolute bottom-0.5 left-0.5 bg-neutral-50 px-1 font-mono text-[8px] text-neutral-900">
            {String(index).padStart(2, '0')}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="truncate font-display text-lg leading-tight text-neutral-900">
            {item.title ?? (item.status === 'error' ? 'Unknown listing' : 'Pending listing')}
          </h3>
          <button
            onClick={() => onRemove(item.id)}
            className="flex-none font-mono text-[10px] uppercase tracking-wide text-neutral-400 hover:text-neutral-900"
          >
            Remove
          </button>
        </div>

        <div className="mt-1.5 flex items-center gap-2 font-mono text-[9px] uppercase tracking-wider text-neutral-500">
          <span>{SITE_NAMES[item.site] ?? item.site}</span>
          {item.status !== 'active' && <span>· {item.status}</span>}
        </div>

        <div className="mt-3 flex items-center justify-between">
          <span className="font-mono text-sm text-neutral-900">
            {formatMoney(item.currentPrice, item.currency)}
            {item.bidCount != null && (
              <span className="ml-1.5 font-mono text-[10px] text-neutral-500">
                · {item.bidCount} bids
              </span>
            )}
          </span>
          <span
            className={
              endingSoon
                ? 'bg-brand px-1.5 py-0.5 font-mono text-xs font-bold uppercase tracking-wide text-white'
                : 'font-mono text-xs uppercase text-neutral-900'
            }
          >
            {formatEndTime(item.endTime)}
          </span>
        </div>

        {(problem || item.lastReadAt !== null) && (
          <div className="mt-2 font-mono text-[9px] uppercase tracking-wider text-neutral-400">
            {problem && (
              <div className="mb-1 flex items-baseline justify-between gap-2 text-neutral-900">
                <span>{problem.text}</span>
                {problem.canRetry && (
                  <button
                    onClick={() => void retryItem(item.id)}
                    className="flex-none uppercase tracking-wider underline underline-offset-4 hover:text-neutral-500"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            {item.lastReadAt !== null && `Updated ${formatAgo(item.lastReadAt)}`}
          </div>
        )}

        <div className="mt-3 flex gap-4">
          {item.status !== 'ended' && (
            <PanelToggle active={open === 'alerts'} onClick={() => toggle('alerts')}>
              Alerts{alertCount > 0 && ` · ${alertCount} on`}
            </PanelToggle>
          )}
          <PanelToggle active={open === 'history'} onClick={() => toggle('history')}>
            History
          </PanelToggle>
        </div>
        {open === 'alerts' && item.status !== 'ended' && (
          <AlertSettings item={item} onDone={() => setOpen(null)} />
        )}
        {open === 'history' && (
          <Suspense fallback={null}>
            <PriceHistory itemId={item.id} currency={item.currency} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

function PanelToggle(props: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={props.onClick}
      aria-expanded={props.active}
      className={`text-left font-mono text-[10px] uppercase tracking-wide hover:text-neutral-900 ${
        props.active ? 'text-neutral-900 underline underline-offset-4' : 'text-neutral-400'
      }`}
    >
      {props.children}
    </button>
  );
}
