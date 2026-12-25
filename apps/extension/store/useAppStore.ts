import { create } from 'zustand';
import type { Item, ItemStatus } from '@dvl/core';

// What the popup and dashboard show: the saved items, and how the list is sorted
// and filtered.

/** How the dashboard list is ordered. */
export type SortKey = 'endTime' | 'price' | 'createdAt';

/** Status filter — a single `ItemStatus`, or 'all' for no filtering. */
export type StatusFilter = ItemStatus | 'all';

/** Top-level load state for the UI shell. */
export type AppStatus = 'loading' | 'ready' | 'error';

interface AppState {
  // --- items ---
  items: Item[];

  // --- ui slice ---
  status: AppStatus;
  error: string | null;
  search: string;
  sort: SortKey;
  statusFilter: StatusFilter;

  // --- actions ---
  setItems: (items: Item[]) => void;
  setError: (error: string) => void;
  setSearch: (search: string) => void;
  setSort: (sort: SortKey) => void;
  setStatusFilter: (filter: StatusFilter) => void;
}

export const useAppStore = create<AppState>((set) => ({
  // --- initial state ---
  items: [],
  status: 'loading',
  error: null,
  search: '',
  sort: 'endTime',
  statusFilter: 'all',

  // --- actions ---
  setItems: (items) => set({ items, status: 'ready', error: null }),
  setError: (error) => set({ error, status: 'error' }),
  setSearch: (search) => set({ search }),
  setSort: (sort) => set({ sort }),
  setStatusFilter: (statusFilter) => set({ statusFilter }),
}));

/**
 * Derived list for the dashboard: filter (search, then status), then
 * sort a COPY (mutating state.items breaks Zustand equality / React renders).
 * Null endTime (BIN/GTC) and null prices sort last; createdAt is newest-first.
 * Call as `useAppStore(useShallow(selectVisibleItems))`: it returns a new array every time.
 */
export function selectVisibleItems(state: AppState): Item[] {
  const query = state.search.trim().toLowerCase();

  const filtered = state.items.filter((item) => {
    if (query && !(item.title ?? '').toLowerCase().includes(query)) return false;
    if (state.statusFilter !== 'all' && item.status !== state.statusFilter) return false;
    return true;
  });

  const asc = (a: number | null, b: number | null) => {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  };

  return [...filtered].sort((a, b) => {
    switch (state.sort) {
      case 'endTime':
        return asc(a.endTime, b.endTime);
      case 'createdAt':
        return b.createdAt - a.createdAt;
      case 'price':
        return asc(a.currentPrice, b.currentPrice);
    }
  });
}
