// Cloud Functions entry point: thin wrappers only, logic lives in the modules.
//
// NEVER deploy `poller` before Blaze and the billing kill-switch are live and
// tested (CLAUDE.md, Phase 3 steps 10-11).
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineSecret } from 'firebase-functions/params';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { onMessagePublished } from 'firebase-functions/v2/pubsub';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { disableBilling, isOverBudget } from './billing';
import { deleteHistory, enforceItemCap } from './items';
import { RUN_TIMEOUT_SECONDS } from './limits';
import { runPoll, type Sources } from './poll/run';
import { createSources } from './sources';

initializeApp();
setGlobalOptions({ region: 'us-central1', maxInstances: 5, memory: '256MiB' });

const ebayClientId = defineSecret('EBAY_CLIENT_ID');
const ebayClientSecret = defineSecret('EBAY_CLIENT_SECRET');
let sources: Sources | undefined; // kept across warm runs so eBay's token is reused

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
    sources ??= createSources({
      clientId: ebayClientId.value(),
      clientSecret: ebayClientSecret.value(),
    });
    for (const [site, summary] of Object.entries(await runPoll({ db: getFirestore(), sources }))) {
      if (summary.siteChanged) logger.error('site may have changed', { site });
      if (summary.outcome === 'failed') logger.error('poll failed', { site, ...summary });
      else if (summary.outcome !== 'idle') logger.info('poll', { site, ...summary });
    }
  },
);

export const onItemCreated = onDocumentCreated('users/{uid}/items/{itemId}', async (event) => {
  const { uid, itemId } = event.params;
  if (await enforceItemCap(getFirestore(), uid, itemId)) logger.warn('item cap hit', { uid });
});

export const onItemDeleted = onDocumentDeleted('users/{uid}/items/{itemId}', async (event) => {
  await deleteHistory(getFirestore(), event.params.uid, event.params.itemId);
});

/** Billing kill-switch: the budget publishes to this topic (step 10). */
export const killSwitch = onMessagePublished(
  { topic: 'billing-budget', maxInstances: 1, retry: true },
  async (event) => {
    let message: unknown = null;
    try {
      message = event.data.message.json;
    } catch {
      // not JSON: handled as "not over budget" below
    }
    if (!isOverBudget(message)) {
      logger.info('budget message, no action', { message });
      return;
    }
    // A local run has the developer's real credentials; never let it act.
    if (process.env.FUNCTIONS_EMULATOR === 'true') {
      logger.warn('over budget: would disable billing');
      return;
    }
    const projectId = process.env.GCLOUD_PROJECT;
    if (!projectId) throw new Error('GCLOUD_PROJECT is not set');
    const { access_token } = await applicationDefault().getAccessToken();
    logger.error('over budget', { message, result: await disableBilling(projectId, access_token) });
  },
);
