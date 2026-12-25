import { AddItemForm } from '@/components/AddItemForm';
import { DashboardToolbar } from '@/components/DashboardToolbar';
import { ItemList } from '@/components/ItemList';
import { useItemsSync } from '@/lib/useItemsSync';
import { useAppStore } from '@/store/useAppStore';

/** The full page, opened from the popup: header, add form, toolbar, list. */
export default function App() {
  useItemsSync();
  const count = useAppStore((s) => s.items.length);

  return (
    <div className="flex h-full w-full flex-col bg-neutral-50 font-sans text-neutral-900">
      <header className="flex flex-none items-end justify-between border-b-2 border-neutral-900 px-10 py-8">
        <h1 className="font-display text-4xl leading-none">DVL</h1>
        <span className="font-mono text-[10px] uppercase tracking-wider text-neutral-900">
          {count} {count === 1 ? 'lot' : 'lots'} tracked
        </span>
      </header>

      <div className="flex-none border-b-2 border-neutral-900 px-10 py-5">
        <AddItemForm />
      </div>

      <div className="flex-none border-b-2 border-neutral-900 px-10 py-5">
        <DashboardToolbar />
      </div>

      <main className="min-h-0 flex-1 overflow-y-auto px-10 py-8">
        <ItemList />
      </main>
    </div>
  );
}
