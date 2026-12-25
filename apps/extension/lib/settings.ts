import { announce, getDb, watch } from './db';

const REMINDER = 'defaultReminder';
const FIRST_REMINDER = 10;

/** Minutes before the end that newly added items remind at; null = off. */
export async function readDefaultReminder(): Promise<number | null> {
  const saved = (await (await getDb()).get('values', REMINDER)) as number | null | undefined;
  return saved === undefined ? FIRST_REMINDER : saved;
}

export async function saveDefaultReminder(minutes: number | null): Promise<void> {
  await (await getDb()).put('values', minutes, REMINDER);
  announce('settings');
}

export const subscribeToDefaultReminder = (onChange: (minutes: number | null) => void) =>
  watch('settings', readDefaultReminder, onChange);
