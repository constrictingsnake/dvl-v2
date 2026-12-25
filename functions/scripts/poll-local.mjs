// Run the real poller once against the LOCAL Firestore emulator with live eBay
// data (the emulator doesn't fire schedules). Start `pnpm emulators:start` first.
//   node functions/scripts/poll-local.mjs [--all]   --all: poll everything now
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { readSecrets } from './secrets.mjs';

// Never let this reach the real project.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
initializeApp({ projectId: 'dvl-auction-tracker' });
const db = getFirestore();

const root = fileURLToPath(new URL('..', import.meta.url));
const outfile = `${root}/scripts/.poll-local.bundle.mjs`;
await build({
  stdin: {
    contents: `export { runPoll } from './src/poll/run'; export { createEbayClient } from './src/ebay/client';`,
    resolveDir: root,
  },
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['firebase-admin/*'],
});
const { runPoll, createEbayClient } = await import(outfile);
await rm(outfile);

if (process.argv.includes('--all')) {
  const tracked = await db.collectionGroup('items').where('nextPollAt', '>', new Date(0)).get();
  await Promise.all(tracked.docs.map((d) => d.ref.update({ nextPollAt: Timestamp.now() })));
}
console.log(await runPoll({ db, ebay: createEbayClient(readSecrets()) }));
