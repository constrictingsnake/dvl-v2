import { useEffect } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { subscribeToItems } from './tracking';

/** Keeps the store's items matching what's saved. Mount once per page. */
export function useItemsSync(): void {
  useEffect(() => {
    const { setItems, setError } = useAppStore.getState();
    return subscribeToItems(setItems, (e) => setError(e.message));
  }, []);
}
