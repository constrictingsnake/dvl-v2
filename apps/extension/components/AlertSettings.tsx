import { useState } from 'react';
import type { Item } from '@dvl/core';
import { saveAlertSettings } from '@/lib/actions';
import { parseMoneyInput, toMoneyInput } from '@/lib/formatMoney';
import { REMINDER_OPTIONS } from '@/lib/settings';
import { thresholdDirection } from '@/lib/tracking';

const labelCls = 'font-mono text-[9px] uppercase tracking-wider text-neutral-500';
const fieldCls =
  'mt-1 block w-full border border-neutral-900 bg-white px-2 py-1 font-mono text-xs ' +
  'text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-900';

/** Per-item alert settings, opened inline on the card. Saving is explicit. */
export function AlertSettings({ item, onDone }: { item: Item; onDone: () => void }) {
  const [reminder, setReminder] = useState(String(item.notify.minutesBefore ?? ''));
  const [threshold, setThreshold] = useState(
    toMoneyInput(item.notify.priceThreshold, item.currency),
  );
  const [maxBid, setMaxBid] = useState(toMoneyInput(item.maxBid, item.currency));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isBin = item.listingType === 'bin';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const priceThreshold = parseMoneyInput(threshold, item.currency);
    const bid = parseMoneyInput(maxBid, item.currency);
    if (priceThreshold === undefined || bid === undefined) {
      setError(`Enter a price like ${toMoneyInput(12500, item.currency)}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveAlertSettings(item.id, {
        minutesBefore: reminder === '' ? null : Number(reminder),
        priceThreshold,
        maxBid: bid,
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 border-t border-neutral-900 pt-4">
      <div className="grid grid-cols-3 gap-3">
        {!isBin && (
          <label className={labelCls}>
            Before close
            <select
              className={fieldCls}
              value={reminder}
              onChange={(e) => setReminder(e.target.value)}
            >
              <option value="">OFF</option>
              {REMINDER_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m} MIN
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={labelCls}>
          {thresholdDirection(item) === 'below' ? 'Price drops to' : 'Price reaches'}
          <input
            className={fieldCls}
            inputMode="decimal"
            placeholder="OFF"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
        </label>
        {!isBin && (
          <label className={labelCls}>
            My max bid
            <input
              className={fieldCls}
              inputMode="decimal"
              placeholder="NONE"
              value={maxBid}
              onChange={(e) => setMaxBid(e.target.value)}
            />
          </label>
        )}
      </div>
      <div className="mt-3 flex items-center gap-4">
        <button
          type="submit"
          disabled={busy}
          className="border border-neutral-900 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-900 hover:bg-neutral-900 hover:text-white disabled:opacity-50"
        >
          Save
        </button>
        {error && <p className="font-mono text-[10px] text-neutral-900">{error}</p>}
      </div>
    </form>
  );
}
