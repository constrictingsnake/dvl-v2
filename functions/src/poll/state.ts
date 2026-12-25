import { randomUUID } from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { CIRCUIT_BREAKER, RUN_LEASE_SECONDS, SITE_LIMITS, type PolledSite } from '../limits';

/**
 * One doc per site holding its run lease, circuit breaker and daily call count,
 * so trouble on one site can't stop the others. Client rules only open users/, so users can't reach it.
 */
export interface PollerState {
  leaseId: string | null;
  leaseUntil: Timestamp | null;
  consecutiveFailures: number;
  trippedUntil: Timestamp | null;
  lastFailure: string | null;
  callDay: string;
  callsToday: number;
}

const EMPTY: PollerState = {
  leaseId: null,
  leaseUntil: null,
  consecutiveFailures: 0,
  trippedUntil: null,
  lastFailure: null,
  callDay: '',
  callsToday: 0,
};

/** eBay keeps the original name from when it was the only site. */
export const stateRef = (db: Firestore, site: PolledSite) =>
  db.doc(site === 'ebay' ? 'system/poller' : `system/poller-${site}`);

/** eBay's quota day resets at midnight Pacific (confirmed via its rate_limit API). Other sites have no quota, so any day does. */
const quotaDay = (nowMs: number) =>
  new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

/** Counter changes for a failed run; trips the breaker at the threshold. */
function failure(state: PollerState, reason: string, nowMs: number, tripNow = false) {
  const consecutiveFailures = state.consecutiveFailures + 1;
  const trip = tripNow || consecutiveFailures >= CIRCUIT_BREAKER.consecutiveFailureThreshold;
  return {
    consecutiveFailures,
    lastFailure: reason.slice(0, 200),
    trippedUntil: trip
      ? Timestamp.fromMillis(nowMs + CIRCUIT_BREAKER.cooldownSeconds * 1000)
      : null,
  };
}

export type Lease =
  | { ok: true; id: string; callsLeft: number }
  | { ok: false; reason: 'busy' | 'tripped' | 'over_budget' };

/** Take the run lease, unless another run holds it or a limit says stop. */
export function acquireLease(db: Firestore, site: PolledSite, nowMs: number): Promise<Lease> {
  return db.runTransaction(async (tx): Promise<Lease> => {
    const snap = await tx.get(stateRef(db, site));
    let state: PollerState = { ...EMPTY, ...(snap.data() as Partial<PollerState> | undefined) };

    if (state.trippedUntil && state.trippedUntil.toMillis() > nowMs) {
      return { ok: false, reason: 'tripped' };
    }
    if (state.leaseUntil && state.leaseUntil.toMillis() > nowMs) {
      return { ok: false, reason: 'busy' };
    }
    // An expired lease nobody released means that run crashed. Count it, or a
    // crash loop would never trip the breaker.
    if (state.leaseUntil) {
      state = { ...state, ...failure(state, 'previous run crashed', nowMs) };
      if (state.trippedUntil) {
        tx.set(stateRef(db, site), { ...state, leaseId: null, leaseUntil: null });
        return { ok: false, reason: 'tripped' };
      }
    }

    const callDay = quotaDay(nowMs);
    const callsToday = state.callDay === callDay ? state.callsToday : 0;
    if (callsToday >= SITE_LIMITS[site].dailyCalls) return { ok: false, reason: 'over_budget' };

    const id = randomUUID();
    tx.set(stateRef(db, site), {
      ...state,
      leaseId: id,
      leaseUntil: Timestamp.fromMillis(nowMs + RUN_LEASE_SECONDS * 1000),
      callDay,
      callsToday,
    });
    return { ok: true, id, callsLeft: SITE_LIMITS[site].dailyCalls - callsToday };
  });
}

/** Count calls BEFORE making them, so a crash can't lose track of spent quota. */
export async function reserveCalls(
  db: Firestore,
  site: PolledSite,
  leaseId: string,
  calls: number,
): Promise<void> {
  await db.runTransaction(async (tx) => {
    const state = (await tx.get(stateRef(db, site))).data() as PollerState | undefined;
    if (state?.leaseId !== leaseId) throw new Error('lost the poller lease');
    tx.update(stateRef(db, site), { callsToday: state.callsToday + calls });
  });
}

/** Release the lease and record how the run went. */
export async function releaseLease(
  db: Firestore,
  site: PolledSite,
  leaseId: string,
  nowMs: number,
  failed: { reason: string; trip: boolean } | null,
  extraCalls = 0, // made beyond what was reserved
): Promise<void> {
  await db.runTransaction(async (tx) => {
    const state = (await tx.get(stateRef(db, site))).data() as PollerState | undefined;
    if (state?.leaseId !== leaseId) return; // expired and taken over
    tx.update(stateRef(db, site), {
      leaseId: null,
      leaseUntil: null,
      callsToday: state.callsToday + extraCalls,
      ...(failed
        ? failure(state, failed.reason, nowMs, failed.trip)
        : { consecutiveFailures: 0, trippedUntil: null }),
    });
  });
}
