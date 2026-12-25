// The poller as a background process on your own computer, for running without
// Cloud Functions (which need billing). Installed by scripts/local-poller.mjs.
//   node poller.mjs <functions dir> [--once]
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { runMaintenance } from './maintenance';
import { runPoll } from './poll/run';
import { createSources } from './sources';

const PROJECT = 'dvl-auction-tracker';
const INTERVAL_MS = 60_000;

const [dir, flag] = process.argv.slice(2);
const log = (message: string, data: object = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...data }));

function secret(name: string): string {
  const value = readFileSync(`${dir}/.secret.local`, 'utf8').match(
    new RegExp(`^${name}=(.+)$`, 'm'),
  )?.[1];
  if (!value?.trim()) throw new Error(`${name} is missing from functions/.secret.local`);
  return value.trim();
}

if (process.env.FIRESTORE_EMULATOR_HOST) {
  initializeApp({ projectId: PROJECT });
} else {
  const key = JSON.parse(readFileSync(`${dir}/.service-account.local`, 'utf8'));
  if (key.project_id !== PROJECT) throw new Error(`key is for ${key.project_id}, not ${PROJECT}`);
  initializeApp({ credential: cert(key), projectId: PROJECT });
}
const db = getFirestore();
const sources = createSources({
  clientId: secret('EBAY_CLIENT_ID'),
  clientSecret: secret('EBAY_CLIENT_SECRET'),
});

const SITE_NAMES: Record<string, string> = {
  ebay: 'eBay',
  yahoo: 'Yahoo! Japan Auctions',
  yahoo_flea: 'Yahoo! Japan flea market',
};

/** Shown on this Mac only: users can't fix an adapter, and their cards already say what's wrong. */
function warnSiteChanged(site: string) {
  const text = `${SITE_NAMES[site] ?? site} may have changed its pages. Listings can't be read.`;
  const script = `display notification ${JSON.stringify(text)} with title "Auction Tracker"`;
  execFile('/usr/bin/osascript', ['-e', script], (error) => {
    if (error) log('could not show notification', { error: String(error) });
  });
}

async function tick() {
  for (const [site, summary] of Object.entries(await runPoll({ db, sources }))) {
    if (summary.outcome !== 'idle' || flag === '--once') log('poll', { site, ...summary });
    if (summary.siteChanged) warnSiteChanged(site);
  }
  const cleaned = await runMaintenance(db, Date.now());
  if (cleaned) log('daily cleanup', cleaned);
}

if (flag === '--once') {
  await tick();
  process.exit(0);
}

// Finish the current check before quitting, so its lease is released.
let stopping = false;
let wake = () => {};
process.on('SIGTERM', () => {
  stopping = true;
  wake();
});

log('started');
let lastError = '';
while (!stopping) {
  try {
    await tick();
    if (lastError) log('recovered');
    lastError = '';
  } catch (error) {
    // Usually just offline. Log each new problem once, not every minute.
    const message = String(error);
    if (message !== lastError) log('check failed', { error: message });
    lastError = message;
  }
  if (stopping) break;
  await new Promise<void>((resolve) => {
    wake = resolve;
    setTimeout(resolve, INTERVAL_MS);
  });
}
log('stopped');
process.exit(0);
