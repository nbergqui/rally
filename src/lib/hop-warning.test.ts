import { describe, expect, it, vi } from "vitest";
import { HopMemory, type GpsRefreshHopFetcher } from "./hop-memory";
import {
  gpsRefreshMissingHops,
  missingHopLabel,
  missingHopRequests,
  NO_MISSING_HOPS,
  visibleMissingHops,
} from "./hop-warning";
import {
  CURRENT_LOCATION,
  plannedHopRequests,
  remainingHopRequests,
  setInclude,
  setPosition,
  type Bonus,
  type Hop,
  type HopRequest,
  type Snapshot,
} from "./snapshot";

function bonus(code: string, ordinal: number, overrides: Partial<Bonus> = {}): Bonus {
  return {
    BonusID: ordinal,
    BonusCode: code,
    BonusName: code,
    Points: 100,
    Latitude: 40 + ordinal / 100,
    Longitude: -75,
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

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    bonuses: [bonus("A", 10), bonus("B", 20), bonus("C", 30)],
    stops: [],
    legs: [{ LegId: 1, Leg: 1, StartTime: null, CheckpointTime: null }],
    activeLeg: 1,
    hops: [],
    position: { latitude: 39.9, longitude: -75 },
    remainingHops: [],
    ...overrides,
  };
}

function hopFor(request: HopRequest): Hop {
  return {
    fromBonusCode: request.fromBonusCode,
    toBonusCode: request.toBonusCode,
    distanceMiles: 10,
    travelTimeMinutes: 12,
  };
}

async function loadAllBut(memory: HopMemory, ride: Snapshot, missing: string[]) {
  await memory.load(
    [...plannedHopRequests(ride), ...remainingHopRequests(ride)],
    async (requests) =>
      requests
        .filter((request) => !missing.includes(missingHopLabel(request)))
        .map(hopFor),
  );
  return {
    planned: missingHopRequests(plannedHopRequests(ride), memory),
    remaining: missingHopRequests(remainingHopRequests(ride), memory),
  };
}

function labels(requests: HopRequest[]): string[] {
  return requests.map(missingHopLabel);
}

describe("missing hop warning", () => {
  it("shows nothing before any hop load has finished", () => {
    expect(visibleMissingHops(snapshot(), NO_MISSING_HOPS, new HopMemory())).toEqual([]);
  });

  it("shows nothing when every hop has a travel time", async () => {
    const memory = new HopMemory();
    const ride = snapshot();
    const settled = await loadAllBut(memory, ride, []);
    expect(visibleMissingHops(ride, settled, memory)).toEqual([]);
  });

  it("treats a zero travel time as present", async () => {
    const memory = new HopMemory();
    const requests = plannedHopRequests(snapshot());
    await memory.load(requests, async (batch) =>
      batch.map((request) => ({ ...hopFor(request), travelTimeMinutes: 0 })),
    );
    expect(missingHopRequests(requests, memory)).toEqual([]);
  });

  it("reports each missing hop once across the planned and remaining chains", async () => {
    const memory = new HopMemory();
    const ride = snapshot();
    const settled = await loadAllBut(memory, ride, ["GPS → A", "B → C"]);
    expect(labels(visibleMissingHops(ride, settled, memory))).toEqual([
      "GPS → A",
      "B → C",
    ]);
  });

  it("reports a missing planned hop between visited bonuses", async () => {
    const memory = new HopMemory();
    const ride = snapshot({
      bonuses: [
        bonus("A", 10, { Visited: true }),
        bonus("B", 20, { Visited: true }),
        bonus("C", 30),
      ],
    });
    const settled = await loadAllBut(memory, ride, ["A → B"]);
    expect(labels(visibleMissingHops(ride, settled, memory))).toEqual(["A → B"]);
  });

  it("clears once the missing hop becomes available", async () => {
    const memory = new HopMemory();
    const ride = snapshot();
    const settled = await loadAllBut(memory, ride, ["B → C"]);
    await memory.load(plannedHopRequests(ride), async (requests) => requests.map(hopFor));
    expect(visibleMissingHops(ride, settled, memory)).toEqual([]);
  });

  it("drops a missing hop the ride no longer uses", async () => {
    const memory = new HopMemory();
    const ride = snapshot();
    const settled = await loadAllBut(memory, ride, ["B → C"]);
    expect(
      visibleMissingHops(setInclude(ride, "C", false, new Date()), settled, memory),
    ).toEqual([]);
  });

  it("does not report new hops while an edit or GPS refresh is loading", async () => {
    const memory = new HopMemory();
    const ride = snapshot({
      bonuses: [bonus("A", 10), bonus("B", 20), bonus("C", 30, { Include: false })],
    });
    const settled = await loadAllBut(memory, ride, []);
    const edited = setInclude(ride, "C", true, new Date("2026-12-01T00:00:00.000Z"));
    const moved = setPosition(ride, { latitude: 39.95, longitude: -75 });
    expect(visibleMissingHops(edited, settled, memory)).toEqual([]);
    expect(visibleMissingHops(moved, settled, memory)).toEqual([]);
  });

  it("ignores bonuses without coordinates", async () => {
    const memory = new HopMemory();
    const ride = snapshot({
      bonuses: [bonus("A", 10), bonus("B", 20, { Latitude: null })],
    });
    const settled = await loadAllBut(memory, ride, []);
    expect(visibleMissingHops(ride, settled, memory)).toEqual([]);
  });
});

describe("missing hops on GPS refresh", () => {
  it("reports a failed GPS hop without adding Azure calls", async () => {
    const memory = new HopMemory();
    const ride = snapshot();
    await loadAllBut(memory, ride, ["B → C"]);
    const moved = setPosition(ride, { latitude: 39.95, longitude: -75 });
    const requests = remainingHopRequests(moved);
    const fetchGps = vi.fn<GpsRefreshHopFetcher>(async () => []);
    await memory.loadGpsRefresh(requests, fetchGps);

    expect(fetchGps).toHaveBeenCalledTimes(1);
    const call = fetchGps.mock.calls[0][0];
    expect(call.live?.fromBonusCode).toBe(CURRENT_LOCATION);
    expect(labels(call.cachedOnly)).toEqual(["B → C"]);
    expect(labels(gpsRefreshMissingHops(requests, memory, [], false))).toEqual([
      "GPS → A",
      "B → C",
    ]);
  });

  it("does not newly flag bonus hops while an edit is still loading", async () => {
    const memory = new HopMemory();
    const ride = snapshot();
    const settled = await loadAllBut(memory, ride, ["A → B"]);
    const extended = snapshot({
      bonuses: [...ride.bonuses, bonus("D", 40)],
      position: { latitude: 39.95, longitude: -75 },
    });
    const requests = remainingHopRequests(extended);
    expect(
      labels(gpsRefreshMissingHops(requests, memory, settled.remaining, true)),
    ).toEqual(["GPS → A", "A → B"]);
  });
});
