import type { HopMemory } from "./hop-memory";
import {
  CURRENT_LOCATION,
  plannedHopRequests,
  remainingHopRequests,
  type HopRequest,
  type Snapshot,
} from "./snapshot";

type HopLookup = Pick<HopMemory, "has">;

/** Missing hops recorded when each chain's load finished. */
export type SettledMissingHops = {
  planned: HopRequest[];
  remaining: HopRequest[];
};

export const NO_MISSING_HOPS: SettledMissingHops = { planned: [], remaining: [] };

function pairKey(request: HopRequest): string {
  return `${request.fromBonusCode}\u0000${request.toBonusCode}`;
}

/** Requests a finished load left without a travel time. */
export function missingHopRequests(
  requests: HopRequest[],
  memory: HopLookup,
): HopRequest[] {
  return requests.filter((request) => !memory.has(request));
}

/**
 * GPS refresh reads bonus -> bonus hops cache-only. While an edit is still
 * loading its own hops, only the GPS hop may be newly reported missing.
 */
export function gpsRefreshMissingHops(
  requests: HopRequest[],
  memory: HopLookup,
  previous: HopRequest[],
  editPending: boolean,
): HopRequest[] {
  const missing = missingHopRequests(requests, memory);
  if (!editPending) return missing;
  const before = new Set(previous.map(pairKey));
  return missing.filter(
    (request) =>
      request.fromBonusCode === CURRENT_LOCATION || before.has(pairKey(request)),
  );
}

/**
 * Settled missing hops that the current ride still uses and that are still
 * unavailable, each pair once. Hops that have not finished loading are never
 * in `settled`, so they cannot raise a warning.
 */
export function visibleMissingHops(
  snapshot: Snapshot,
  settled: SettledMissingHops,
  memory: HopLookup,
): HopRequest[] {
  const used = new Set(
    [...remainingHopRequests(snapshot), ...plannedHopRequests(snapshot)].map(pairKey),
  );
  const shown = new Set<string>();
  const visible: HopRequest[] = [];
  for (const request of [...settled.remaining, ...settled.planned]) {
    const key = pairKey(request);
    if (!used.has(key) || shown.has(key) || memory.has(request)) continue;
    shown.add(key);
    visible.push(request);
  }
  return visible;
}

export function missingHopLabel(request: HopRequest): string {
  const from =
    request.fromBonusCode === CURRENT_LOCATION ? "GPS" : request.fromBonusCode;
  return `${from} → ${request.toBonusCode}`;
}
