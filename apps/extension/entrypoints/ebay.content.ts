// Tracks a listing when its watch button is clicked. Sends only the page's
// address: eBay's User Agreement bans tools that extract data from its pages, so
// everything else comes from the official API (docs/sites.md). Don't read
// listing details here.
import { EBAY_WATCH_BUTTON } from '@dvl/adapters';
import { sendCapture } from '@/lib/capture-messages';

const SAVE_DEBOUNCE_MS = 1_000;

export default defineContentScript({
  matches: ['*://*.ebay.com/itm/*'],
  main() {
    let lastSave = 0;
    // On document, in the capture phase: the button re-renders.
    document.addEventListener(
      'click',
      (e) => {
        if (!(e.target instanceof Element) || !e.target.closest(EBAY_WATCH_BUTTON)) return;
        const now = Date.now();
        if (now - lastSave < SAVE_DEBOUNCE_MS) return;
        lastSave = now;
        void sendCapture(location.href).then((res) => {
          const problem = !res.ok ? res.error : res.outcome === 'full' ? 'the list is full' : null;
          if (problem) console.warn('[auction tracker] not saved:', problem);
        });
      },
      true,
    );
  },
});
