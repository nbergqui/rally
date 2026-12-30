import { describe, expect, it, vi } from "vitest";
import { HopMemory, type GpsRefreshHopFetcher, type HopFetcher } from "./hop-memory";
import { CURRENT_LOCATION, type Hop, type HopRequest } from "./snapshot";

function request(
  fromBonusCode: string,
  toBonusCode: string,
  start: [number, number],
  end: [number, number],
): HopRequest {
  return {
    fromBonusCode,
    toBonusCode,
    startLatitude: start[0],
    startLongitude: start[1],
    endLatitude: end[0],
    endLongitude: end[1],
  };
}

const A: [number, number] = [41.1, -91.1];
const B: [number, number] = [41.2, -91.2];
const C: [number, number] = [41.3, -91.3];

const ab = request("A", "B", A, B);
const bc = request("B", "C", B, C);
const gpsToA = (latitude: number, longitude: number) =>
  request(CURRENT_LOCATION, "A", [latitude, longitude], A);

function hopFor(req: HopRequest): Hop {
  return {
    fromBonusCode: req.fromBonusCode,
    toBonusCode: req.toBonusCode,
    distanceMiles: 10,
    travelTimeMinutes: 12,
  };
}

const echoHops: HopFetcher = async (requests) => requests.map(hopFor);
const echoGpsHops: GpsRefreshHopFetcher = async ({ live, cachedOnly }) =>
  [...(live ? [live] : []), ...cachedOnly].map(hopFor);

describe("HopMemory GPS refresh", () => {
  it("sends only the GPS -> next hop when bonus hops are already in memory", async () => {
    const memory = new HopMemory();
    await memory.load([ab, bc], echoHops);

    const fetchGps = vi.fn(echoGpsHops);
    const remaining = [gpsToA(41.05, -91.05), ab, bc];
    await memory.loadGpsRefresh(remaining, fetchGps);

    expect(fetchGps).toHaveBeenCalledTimes(1);
    expect(fetchGps).toHaveBeenCalledWith({
      live: remaining[0],
      cachedOnly: [],
    });
    expect(memory.hopsFor(remaining).map((hop) => hop.fromBonusCode)).toEqual([
      CURRENT_LOCATION,
      "A",
      "B",
    ]);
  });

  it("asks for unknown bonus hops cache-only, never as live", async () => {
    const memory = new HopMemory();
    await memory.load([ab], echoHops);

    const fetchGps = vi.fn(echoGpsHops);
    await memory.loadGpsRefresh([gpsToA(41.05, -91.05), ab, bc], fetchGps);

    expect(fetchGps).toHaveBeenCalledWith({
      live: gpsToA(41.05, -91.05),
      cachedOnly: [bc],
    });
  });

  it("makes no request at all when the rounded position has not moved", async () => {
    const memory = new HopMemory();
    await memory.load([ab, bc], echoHops);
    await memory.loadGpsRefresh([gpsToA(41.0500001, -91.05), ab, bc], echoGpsHops);

    const fetchGps = vi.fn(echoGpsHops);
    await memory.loadGpsRefresh([gpsToA(41.0500002, -91.05), ab, bc], fetchGps);
    expect(fetchGps).not.toHaveBeenCalled();
  });

  it("retries a bonus hop the server could not supply (cache-only) on the next load", async () => {
    const memory = new HopMemory();
    await memory.loadGpsRefresh([gpsToA(41.05, -91.05), ab], async ({ live }) =>
      live ? [hopFor(live)] : [],
    );
    expect(memory.has(ab)).toBe(false);

    const fetchHops = vi.fn(echoHops);
    await memory.load([ab], fetchHops);
    expect(fetchHops).toHaveBeenCalledWith([ab]);
  });
});

describe("HopMemory load", () => {
  it("fetches overlapping planned and remaining hops once, in one batch", async () => {
    const memory = new HopMemory();
    const fetchHops = vi.fn(echoHops);
    const gps = gpsToA(41.05, -91.05);
    await memory.load([ab, bc, gps, ab, bc], fetchHops);

    expect(fetchHops).toHaveBeenCalledTimes(1);
    expect(fetchHops).toHaveBeenCalledWith([ab, bc, gps]);
  });

  it("reuses an in-flight batch instead of requesting the same hops twice", async () => {
    const memory = new HopMemory();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchHops = vi.fn(async (requests: HopRequest[]) => {
      await gate;
      return requests.map(hopFor);
    });

    const first = memory.load([ab, bc], fetchHops);
    const second = memory.load([ab, bc], fetchHops);
    release();
    await Promise.all([first, second]);

    expect(fetchHops).toHaveBeenCalledTimes(1);
    expect(memory.hopsFor([ab, bc])).toHaveLength(2);
  });

  it("labels remembered hops with the codes of the request that reads them", async () => {
    const memory = new HopMemory();
    await memory.load([ab], echoHops);
    const sameCoords = request("X", "Y", A, B);
    expect(memory.hopsFor([sameCoords])).toEqual([
      { fromBonusCode: "X", toBonusCode: "Y", distanceMiles: 10, travelTimeMinutes: 12 },
    ]);
  });
});

describe("HopMemory seed", () => {
  it("restores saved hops without fetching", async () => {
    const memory = new HopMemory();
    memory.seed([ab, bc], [hopFor(ab), hopFor(bc)]);
    expect(memory.has(ab)).toBe(true);
    expect(memory.hopsFor([ab, bc])).toEqual([hopFor(ab), hopFor(bc)]);
    const fetchHops = vi.fn(echoHops);
    await memory.load([ab, bc], fetchHops);
    expect(fetchHops).not.toHaveBeenCalled();
  });
});

describe("HopMemory clear", () => {
  it("forgets known hops so the next load fetches them again", async () => {
    const memory = new HopMemory();
    await memory.load([ab, bc], echoHops);
    memory.clear();
    expect(memory.hopsFor([ab, bc])).toEqual([]);

    const fetchHops = vi.fn(echoHops);
    await memory.load([ab, bc], fetchHops);
    expect(fetchHops).toHaveBeenCalledWith([ab, bc]);
  });

  it("ignores a batch that was in flight before the clear", async () => {
    const memory = new HopMemory();
    let release: (hops: Hop[]) => void = () => {};
    const stale = memory.load(
      [ab],
      () => new Promise<Hop[]>((resolve) => (release = resolve)),
    );
    memory.clear();
    await memory.load([ab], async () => [{ ...hopFor(ab), travelTimeMinutes: 30 }]);
    release([hopFor(ab)]);
    await stale;
    expect(memory.hopsFor([ab])[0].travelTimeMinutes).toBe(30);
  });
});
