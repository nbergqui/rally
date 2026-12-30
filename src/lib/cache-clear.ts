import { directionsCacheId } from "./directions";
import type { HopFetcher, HopMemory } from "./hop-memory";
import {
  plannedHopRequests,
  remainingBonusHopRequests,
  remainingHopRequests,
  type HopRequest,
  type Snapshot,
} from "./snapshot";

export type CacheClearResult =
  | { kind: "cleared"; removed: number; missing: number }
  | { kind: "clear-failed" }
  | { kind: "reload-failed"; removed: number };

/** Every hop the current ride uses, each coordinate pair once. */
export function rideHopRequests(snapshot: Snapshot): HopRequest[] {
  const seen = new Set<string>();
  return [
    ...plannedHopRequests(snapshot),
    ...remainingHopRequests(snapshot),
    ...remainingBonusHopRequests(snapshot),
  ].filter((request) => {
    const id = directionsCacheId(request);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Clear the shared directions cache, drop the page's hops, and refetch the
 * current ride's hops through the cache-first path that may call Azure.
 * Hops added by an edit or GPS fix during the refetch are picked up too.
 */
export async function clearCacheAndReloadHops({
  clearCache,
  memory,
  fetchHops,
  currentSnapshot,
  onCleared,
}: {
  clearCache: () => Promise<number>;
  memory: HopMemory;
  fetchHops: HopFetcher;
  currentSnapshot: () => Snapshot;
  onCleared: () => void;
}): Promise<CacheClearResult> {
  let removed: number;
  try {
    removed = await clearCache();
  } catch {
    return { kind: "clear-failed" };
  }

  memory.clear();
  onCleared();

  const attempted = new Set<string>();
  try {
    for (;;) {
      const next = rideHopRequests(currentSnapshot()).filter(
        (request) => !attempted.has(directionsCacheId(request)),
      );
      if (next.length === 0) break;
      for (const request of next) attempted.add(directionsCacheId(request));
      await memory.load(next, fetchHops);
    }
  } catch {
    return { kind: "reload-failed", removed };
  }

  const missing = rideHopRequests(currentSnapshot()).filter(
    (request) => !memory.has(request),
  ).length;
  return { kind: "cleared", removed, missing };
}

function routes(count: number): string {
  return `${count} cached ${count === 1 ? "route" : "routes"}`;
}

export function cacheClearMessage(result: CacheClearResult): string {
  switch (result.kind) {
    case "clear-failed":
      return "Could not clear the directions cache. Try again.";
    case "reload-failed":
      return `Directions cache cleared (${routes(result.removed)} removed), but drive times did not reload.`;
    case "cleared":
      return result.missing > 0
        ? `Directions cache cleared (${routes(result.removed)} removed). ${result.missing} travel ${result.missing === 1 ? "time is" : "times are"} still missing.`
        : `Directions cache cleared (${routes(result.removed)} removed). Drive times reloaded.`;
  }
}
