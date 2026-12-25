import { useEffect, useState } from 'react';
import { REMINDER_OPTIONS, saveDefaultReminder, subscribeToDefaultReminder } from '@/lib/settings';
import { useAppStore } from '@/store/useAppStore';
import type { SortKey, StatusFilter } from '@/store/useAppStore';
import type { ItemStatus } from '@dvl/core';

const STATUSES: ItemStatus[] = ['pending', 'active', 'ended', 'stale', 'error'];

const selectCls =
  'bg-transparent font-mono text-[10px] uppercase tracking-wider text-neutral-500 ' +
  'hover:text-neutral-900 focus:text-neutral-900 focus:outline-none cursor-pointer';

export function DashboardToolbar() {
  const search = useAppStore((s) => s.search);
  const setSearch = useAppStore((s) => s.setSearch);
  const sort = useAppStore((s) => s.sort);
  const setSort = useAppStore((s) => s.setSort);
  const statusFilter = useAppStore((s) => s.statusFilter);
  const setStatusFilter = useAppStore((s) => s.setStatusFilter);
  const [reminder, setReminder] = useState<number | null>(null);

  useEffect(() => subscribeToDefaultReminder(setReminder), []);

  return (
    <div className="flex items-center gap-4">
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="SEARCH…"
        className="flex-1 bg-transparent font-mono text-xs uppercase tracking-wider text-neutral-900 placeholder:text-neutral-400 focus:outline-none"
      />

      <select
        className={selectCls}
        value={sort}
        onChange={(e) => setSort(e.target.value as SortKey)}
      >
        <option value="endTime">SORT · ENDING</option>
        <option value="price">SORT · PRICE</option>
        <option value="createdAt">SORT · ADDED</option>
      </select>

      <select
        className={selectCls}
        value={statusFilter}
        onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
      >
        <option value="all">ALL STATUS</option>
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {s.toUpperCase()}
          </option>
        ))}
      </select>

      <select
        className={selectCls}
        title="Reminder for newly added items"
        value={reminder ?? ''}
        onChange={(e) =>
          void saveDefaultReminder(e.target.value === '' ? null : Number(e.target.value))
        }
      >
        <option value="">NEW ITEMS · NO REMINDER</option>
        {REMINDER_OPTIONS.map((m) => (
          <option key={m} value={m}>
            NEW ITEMS · REMIND {m} MIN BEFORE
          </option>
        ))}
      </select>
    </div>
  );
}
