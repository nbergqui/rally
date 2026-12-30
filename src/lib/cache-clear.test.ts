import { describe, expect, it, vi } from "vitest";
import { cacheClearMessage, clearCacheAndReloadHops, rideHopRequests } from "./cache-clear";
import { HopMemory, type HopFetcher } from "./hop-memory";
import { setPosition, type Bonus, type HopRequest, type Snapshot } from "./snapshot";

function bonus(code: string, ordinal: number, overrides: Partial<Bonus> = {}): Bonus {
  return {
    BonusID: ordinal,
    BonusCode: code,
    BonusName: code,
    Points: 100,
    Latitude: 40 + ordinal,
    Longitude: -90 - ordinal,
    AvailableHours: null,
    Description: null,
    Leg: 1,
    Ordinal: ordinal,
    Include: true,
    Visited: false,
    LayoverMinutes: 0,
    ...overrides,
  };
}

function ride(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    bonuses: [bonus("A", 1), bonus("B", 2), bonus("C", 3)],
    stops: [],
    legs: [{ LegId: 1, Leg: 1, StartTime: null, CheckpointTime: null }],
    activeLeg: 1,
    hops: [],
    position: { latitude: 40, longitude: -90 },
    remainingHops: [],
    ...overrides,
  };
}

const echo: HopFetcher = async (requests) =>
  requests.map(({ fromBonusCode, toBonusCode }) => ({
    fromBonusCode,
    toBonusCode,
    distanceMiles: 10,
    travelTimeMinutes: 10,
  }));

const pairs = (requests: HopRequest[]) =>
  requests.map((request) => `${request.fromBonusCode}->${request.toBonusCode}`);

async function setup() {
  const memory = new HopMemory();
  let snapshot = ride();
  await memory.load(rideHopRequests(snapshot), echo);
  const deps = {
    clearCache: vi.fn(async () => 3),
    memory,
    fetchHops: vi.fn(echo),
    currentSnapshot: () => snapshot,
    onCleared: vi.fn(),
  };
  return { deps, set: (next: Snapshot) => (snapshot = next) };
}

describe("clearCacheAndReloadHops", () => {
  it("lists planned and remaining hops once each", () => {
    expect(pairs(rideHopRequests(ride()))).toEqual([
      "A->B",
      "B->C",
      "CURRENT_LOCATION->A",
    ]);
  });

  it("includes remaining bonus hops when there is no GPS position", () => {
    const snapshot = ride({
      position: null,
      bonuses: [bonus("A", 1), bonus("B", 2, { Visited: true }), bonus("C", 3)],
    });
    expect(pairs(rideHopRequests(snapshot))).toEqual(["A->B", "B->C", "A->C"]);
  });

  it("drops remembered hops and refetches the ride's hops", async () => {
    const { deps } = await setup();
    deps.onCleared.mockImplementation(() => {
      expect(deps.memory.hopsFor(rideHopRequests(ride()))).toEqual([]);
    });
    expect(await clearCacheAndReloadHops(deps)).toEqual({
      kind: "cleared",
      removed: 3,
      missing: 0,
    });
    expect(deps.onCleared).toHaveBeenCalledTimes(1);
    expect(deps.fetchHops).toHaveBeenCalledTimes(1);
    expect(pairs(deps.fetchHops.mock.calls[0][0])).toEqual(pairs(rideHopRequests(ride())));
  });

  it("keeps remembered hops when the clear fails", async () => {
    const { deps } = await setup();
    deps.clearCache.mockRejectedValueOnce(new Error("offline"));
    expect(await clearCacheAndReloadHops(deps)).toEqual({ kind: "clear-failed" });
    expect(deps.onCleared).not.toHaveBeenCalled();
    expect(deps.fetchHops).not.toHaveBeenCalled();
    expect(deps.memory.hopsFor(rideHopRequests(ride()))).toHaveLength(3);
  });

  it("reports a failed reload without restoring old hops", async () => {
    const { deps } = await setup();
    deps.fetchHops.mockRejectedValueOnce(new Error("offline"));
    expect(await clearCacheAndReloadHops(deps)).toEqual({
      kind: "reload-failed",
      removed: 3,
    });
    expect(deps.memory.hopsFor(rideHopRequests(ride()))).toEqual([]);
  });

  it("counts hops the reload could not supply without retrying them", async () => {
    const { deps } = await setup();
    deps.fetchHops.mockImplementationOnce((requests) => echo(requests.slice(1)));
    expect(await clearCacheAndReloadHops(deps)).toEqual({
      kind: "cleared",
      removed: 3,
      missing: 1,
    });
    expect(deps.fetchHops).toHaveBeenCalledTimes(1);
  });

  it("also fetches hops for a ride that changed during the reload", async () => {
    const { deps, set } = await setup();
    const moved = setPosition(ride(), { latitude: 39, longitude: -89 });
    deps.fetchHops.mockImplementationOnce((requests) => {
      set(moved);
      return echo(requests);
    });
    expect(await clearCacheAndReloadHops(deps)).toMatchObject({ missing: 0 });
    expect(deps.fetchHops).toHaveBeenCalledTimes(2);
    expect(deps.fetchHops.mock.calls[1][0]).toEqual([rideHopRequests(moved)[2]]);
  });
});

describe("cacheClearMessage", () => {
  it("describes each outcome", () => {
    expect(cacheClearMessage({ kind: "cleared", removed: 1, missing: 0 })).toBe(
      "Directions cache cleared (1 cached route removed). Drive times reloaded.",
    );
    expect(cacheClearMessage({ kind: "cleared", removed: 5, missing: 2 })).toContain(
      "2 travel times are still missing.",
    );
    expect(cacheClearMessage({ kind: "clear-failed" })).toContain(
      "Could not clear the directions cache",
    );
    expect(cacheClearMessage({ kind: "reload-failed", removed: 5 })).toContain(
      "drive times did not reload",
    );
  });
});
