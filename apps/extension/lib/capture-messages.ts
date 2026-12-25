// What the eBay content script sends the background worker (like
// lib/auth-messages.ts). Only the page's address: the worker decides the rest.
import type { AddOutcome } from './tracking';

export interface CaptureMessage {
  type: 'capture:save';
  url: string;
}

export type CaptureResponse = { ok: true; outcome: AddOutcome } | { ok: false; error: string };

/** A dead channel or missing reply comes back as { ok: false }. */
export async function sendCapture(url: string): Promise<CaptureResponse> {
  try {
    const message: CaptureMessage = { type: 'capture:save', url };
    const res = await browser.runtime.sendMessage(message);
    return res ?? { ok: false, error: 'no response from background' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
