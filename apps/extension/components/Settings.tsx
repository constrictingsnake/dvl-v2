import { useEffect, useRef, useState } from 'react';
import { checkSoon } from '@/lib/actions';
import { exportBackup, importBackup } from '@/lib/backup';
import { ebayKeysProblem } from '@/lib/ebay-keys';
import {
  REMINDER_OPTIONS,
  saveDefaultReminder,
  saveEbayKeys,
  subscribeToDefaultReminder,
  type EbayKeys,
} from '@/lib/settings';
import { useEbayKeys } from '@/lib/useEbayKeys';

const labelCls = 'block font-mono text-[10px] uppercase tracking-wider text-neutral-500';
const fieldCls =
  'mt-1 block w-full border border-neutral-900 bg-white px-2 py-1.5 font-mono text-xs ' +
  'text-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900';
const buttonCls =
  'border border-neutral-900 px-3 py-1 font-mono text-[10px] uppercase tracking-wider ' +
  'text-neutral-900 hover:bg-neutral-900 hover:text-white disabled:opacity-50';
const noteCls = 'font-mono text-[10px] text-neutral-900';
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Settings() {
  return (
    <div>
      <Section title="eBay keys">
        <EbayKeysSettings />
      </Section>
      <Section title="Reminder">
        <DefaultReminder />
      </Section>
      <Section title="Backup">
        <Backup />
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-[200px_minmax(0,560px)] gap-10 border-b-2 border-neutral-900 px-10 py-8">
      <h2 className="font-display text-xl leading-tight">{title}</h2>
      <div className="text-sm text-neutral-900">{children}</div>
    </section>
  );
}

function EbayKeysSettings() {
  const keys = useEbayKeys();
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (keys === undefined) return null;
  if (keys === null || replacing) {
    return (
      <EbayKeysForm
        onSaved={() => {
          setReplacing(false);
          setNote('These keys work');
        }}
        onCancel={keys ? () => setReplacing(false) : undefined}
      />
    );
  }

  async function test(saved: EbayKeys) {
    setBusy(true);
    setNote(null);
    const problem = await ebayKeysProblem(saved);
    if (!problem) {
      await saveEbayKeys(saved); // ends any pause from when eBay refused them
      checkSoon();
    }
    setNote(problem ?? 'These keys work');
    setBusy(false);
  }

  return (
    <div>
      <p>Your keys are saved in this browser and used to check eBay listings.</p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button className={buttonCls} disabled={busy} onClick={() => void test(keys)}>
          {busy ? 'Testing…' : 'Test my keys'}
        </button>
        <button className={buttonCls} onClick={() => (setNote(null), setReplacing(true))}>
          Replace
        </button>
        <button className={buttonCls} onClick={() => (setNote(null), void saveEbayKeys(null))}>
          Remove
        </button>
        {note && <p className={noteCls}>{note}</p>}
      </div>
    </div>
  );
}

function EbayKeysForm({ onSaved, onCancel }: { onSaved: () => void; onCancel?: () => void }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const keys = { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
    setBusy(true);
    setError(null);
    try {
      const problem = await ebayKeysProblem(keys);
      if (problem) setError(problem);
      else {
        await saveEbayKeys(keys);
        checkSoon();
        onSaved();
        return; // this form is gone now
      }
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  }

  return (
    <form onSubmit={handleSubmit}>
      <p>
        eBay only shares listing data with people who have their own free developer keys. Yahoo!
        Japan works without this.
      </p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5">
        <li>
          Make an account at{' '}
          <a
            className="underline underline-offset-4 hover:text-neutral-500"
            href="https://developer.ebay.com/my/keys"
            target="_blank"
            rel="noreferrer"
          >
            developer.ebay.com
          </a>
          . Approval can take a day.
        </li>
        <li>Under Application Keys, create a Production keyset.</li>
        <li>
          eBay asks about account deletion notices before turning the keys on. Choose the exemption
          for not storing eBay data: this extension saves listings, never eBay users&apos; details.
        </li>
        <li>Copy the App ID and the Cert ID here.</li>
      </ol>
      <label className={`${labelCls} mt-5`}>
        App ID (Client ID)
        <input
          className={fieldCls}
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <label className={`${labelCls} mt-3`}>
        Cert ID (Client Secret)
        {/* Dots by style, not type="password", or Chrome offers to save it as a login. */}
        <input
          className={`${fieldCls} [-webkit-text-security:disc]`}
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <div className="mt-4 flex items-center gap-4">
        <button
          type="submit"
          disabled={busy}
          className="flex-none bg-brand px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-white hover:bg-neutral-900 disabled:opacity-50"
        >
          {busy ? 'Testing…' : 'Test and save'}
        </button>
        {onCancel && (
          <button type="button" className={buttonCls} onClick={onCancel}>
            Cancel
          </button>
        )}
        {error && <p className={noteCls}>{error}</p>}
      </div>
    </form>
  );
}

function DefaultReminder() {
  const [reminder, setReminder] = useState<number | null>(null);
  useEffect(() => subscribeToDefaultReminder(setReminder), []);
  return (
    <label className={labelCls}>
      For newly added auctions
      <select
        className={fieldCls}
        value={reminder ?? ''}
        onChange={(e) =>
          void saveDefaultReminder(e.target.value === '' ? null : Number(e.target.value))
        }
      >
        <option value="">NO REMINDER</option>
        {REMINDER_OPTIONS.map((m) => (
          <option key={m} value={m}>
            {m} MIN BEFORE CLOSE
          </option>
        ))}
      </select>
    </label>
  );
}

function Backup() {
  const picker = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);

  async function save() {
    try {
      const url = URL.createObjectURL(
        new Blob([await exportBackup()], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `auction-tracker-${new Date().toLocaleDateString('en-CA')}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNote('Saved to your downloads');
    } catch (e) {
      setNote(message(e));
    }
  }

  async function load(file: File) {
    try {
      const { added, kept, skipped } = await importBackup(await file.text());
      checkSoon();
      const parts = [`${added} added`];
      if (kept > 0) parts.push(`${kept} already here`);
      if (skipped > 0) parts.push(`${skipped} skipped`);
      setNote(parts.join(', '));
    } catch (e) {
      setNote(message(e));
    }
  }

  return (
    <div>
      <p>
        Everything is stored in this browser, and removing the extension deletes it. A backup has
        your items, alerts and price history, but not your eBay keys. Importing adds what&apos;s
        missing and leaves the rest alone.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button className={buttonCls} onClick={() => void save()}>
          Export
        </button>
        <button className={buttonCls} onClick={() => picker.current?.click()}>
          Import
        </button>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ''; // so the same file can be picked again
            if (file) void load(file);
          }}
        />
        {note && <p className={noteCls}>{note}</p>}
      </div>
    </div>
  );
}
