import type { CaptureMessage, CaptureResponse } from '@/lib/capture-messages';
import { addItem } from '@/lib/tracking';
import { checkNow, startWorker } from '@/lib/worker';

export default defineBackground(() => {
  startWorker();

  browser.runtime.onMessage.addListener(
    (message: CaptureMessage | { type: 'check:now' }, _sender, sendResponse) => {
      if (message?.type === 'check:now') {
        void checkNow();
        return false;
      }
      if (message?.type !== 'capture:save') return false;
      const reply = (response: CaptureResponse) => sendResponse(response);
      addItem(message.url)
        .then((outcome) => {
          reply({ ok: true, outcome });
          if (outcome === 'created') void checkNow();
        })
        .catch((e: unknown) =>
          reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
        );
      return true; // the answer comes later
    },
  );
});
