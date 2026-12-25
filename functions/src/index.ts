// Cloud Functions entry point: thin wrappers only, logic lives in the modules.
//
// NEVER deploy `poller` before Blaze and the billing kill-switch are live and
// tested (CLAUDE.md, Phase 3 steps 10-11).
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineSecret } from 'firebase-functions/params';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { createEbayClient, type EbayClient } from './ebay/client';
import { deleteHistory, enforceItemCap } from './items';
import { RUN_TIMEOUT_SECONDS } from './limits';
import { runPoll } from './poll/run';

initializeApp();
setGlobalOptions({ region: 'us-central1', maxInstances: 5, memory: '256MiB' });

const ebayClientId = defineSecret('EBAY_CLIENT_ID');
const ebayClientSecret = defineSecret('EBAY_CLIENT_SECRET');
let ebay: EbayClient | undefined; // kept across warm runs so the token is reused

export const poller = onSchedule(
  {
    schedule: 'every 1 minutes',
    secrets: [ebayClientId, ebayClientSecret],
    maxInstances: 1,
    concurrency: 1,
    timeoutSeconds: RUN_TIMEOUT_SECONDS,
    retryCount: 0,
  },
  async () => {
    ebay ??= createEbayClient({
      clientId: ebayClientId.value(),
      clientSecret: ebayClientSecret.value(),
    });
    const summary = await runPoll({ db: getFirestore(), ebay });
    if (summary.outcome === 'failed') logger.error('poll failed', summary);
    else if (summary.outcome !== 'idle') logger.info('poll', summary);
  },
);

export const onItemCreated = onDocumentCreated('users/{uid}/items/{itemId}', async (event) => {
  const { uid, itemId } = event.params;
  if (await enforceItemCap(getFirestore(), uid, itemId)) logger.warn('item cap hit', { uid });
});

export const onItemDeleted = onDocumentDeleted('users/{uid}/items/{itemId}', async (event) => {
  await deleteHistory(getFirestore(), event.params.uid, event.params.itemId);
});
