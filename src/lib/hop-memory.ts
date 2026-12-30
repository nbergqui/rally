import { directionsCacheId } from "./directions";
import { CURRENT_LOCATION, type Hop, type HopRequest } from "./snapshot";

type HopFigures = Pick<Hop, "distanceMiles" | "travelTimeMinutes">;

export type HopFetcher = (requests: HopRequest[]) => Promise<Hop[]>;
export type GpsRefreshHopFetcher = (input: {
  live: HopRequest | null;
  cachedOnly: HopRequest[];
}) => Promise<Hop[]>;

function codePair(fromBonusCode: string, toBonusCode: string): string {
  return `${fromBonusCode}\u0000${toBonusCode}`;
}

/**
 * Page-lifetime hop store on the client, keyed by the same rounded coordinates
 * as RallyDirectionsCache. Bonus coordinates do not change while the page is
 * open, so a hop learned once is reused for every later chain without asking
 * the server again. Failed hops are not stored and are retried.
 */
export class HopMemory {
  private readonly figures = new Map<string, HopFigures>();
  private readonly pending = new Map<string, Promise<void>>();
  private generation = 0;

  /** Forget every hop. Batches already in flight will not refill this store. */
  clear() {
    this.generation += 1;
    this.figures.clear();
    this.pending.clear();
  }

  has(request: HopRequest): boolean {
    return this.figures.has(directionsCacheId(request));
  }

  /** Restore hops saved on the device, matched by from/to codes. */
  seed(requests: HopRequest[], hops: Hop[]): void {
    this.remember(requests, hops);
  }

  /** Known hops for `requests`, in order, labeled with each request's codes. */
  hopsFor(requests: HopRequest[]): Hop[] {
    const hops: Hop[] = [];
    for (const request of requests) {
      const figures = this.figures.get(directionsCacheId(request));
      if (!figures) continue;
      hops.push({
        fromBonusCode: request.fromBonusCode,
        toBonusCode: request.toBonusCode,
        ...figures,
      });
    }
    return hops;
  }

  private remember(requests: HopRequest[], hops: Hop[]) {
    const byCodes = new Map(
      hops.map((hop) => [codePair(hop.fromBonusCode, hop.toBonusCode), hop]),
    );
    for (const request of requests) {
      const hop = byCodes.get(codePair(request.fromBonusCode, request.toBonusCode));
      if (!hop) continue;
      this.figures.set(directionsCacheId(request), {
        distanceMiles: hop.distanceMiles,
        travelTimeMinutes: hop.travelTimeMinutes,
      });
    }
  }

  /**
   * Fetch what is neither known nor already being fetched, as one batch, and
   * wait for any overlapping batch already in flight.
   */
  private async fill(
    candidates: HopRequest[],
    fetchBatch: (requests: HopRequest[]) => Promise<Hop[]>,
  ): Promise<void> {
    const waits = new Set<Promise<void>>();
    const toFetch: HopRequest[] = [];
    const ids = new Set<string>();
    for (const request of candidates) {
      const id = directionsCacheId(request);
      if (this.figures.has(id) || ids.has(id)) continue;
      const pending = this.pending.get(id);
      if (pending) {
        waits.add(pending);
        continue;
      }
      ids.add(id);
      toFetch.push(request);
    }
    if (toFetch.length > 0) {
      const generation = this.generation;
      const batch = fetchBatch(toFetch)
        .then((hops) => {
          if (generation === this.generation) this.remember(toFetch, hops);
        })
        .finally(() => {
          for (const id of ids) {
            if (this.pending.get(id) === batch) this.pending.delete(id);
          }
        });
      for (const id of ids) this.pending.set(id, batch);
      waits.add(batch);
    }
    await Promise.all(waits);
  }

  /** Normal path: unknown hops go to the server, which is cache-first then Azure. */
  load(requests: HopRequest[], fetchHops: HopFetcher): Promise<void> {
    return this.fill(requests, fetchHops);
  }

  /**
   * GPS refresh path: only the current-location hop may reach Azure. Bonus ->
   * bonus hops come from this memory; any not yet known are requested
   * cache-only, so a refresh costs at most one Azure call.
   */
  loadGpsRefresh(
    requests: HopRequest[],
    fetchGpsRefreshHops: GpsRefreshHopFetcher,
  ): Promise<void> {
    return this.fill(requests, (missing) => {
      const live =
        missing.find((request) => request.fromBonusCode === CURRENT_LOCATION) ??
        null;
      const cachedOnly = missing.filter(
        (request) => request.fromBonusCode !== CURRENT_LOCATION,
      );
      return fetchGpsRefreshHops({ live, cachedOnly });
    });
  }
}
