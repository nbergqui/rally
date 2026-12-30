import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RIDE_SNAPSHOT_STORAGE_KEY,
  readRideSnapshot,
  savedSnapshotMatches,
  writeRideSnapshot,
} from "./ride-snapshot";
import type { Snapshot } from "./snapshot";

function installMemoryStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
  };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", { localStorage });
  return { store, localStorage };
}

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    bonuses: [
      {
        BonusID: 1,
        BonusCode: "A",
        BonusName: "Alpha",
        Points: 100,
        Latitude: 41.1,
        Longitude: -91.1,
        AvailableHours: null,
        Description: null,
        Leg: 3,
        Ordinal: 10,
        Include: true,
        Visited: false,
        LayoverMinutes: 5,
      },
    ],
    stops: [],
    legs: [
      {
        LegId: 3,
        Leg: 3,
        StartTime: "2026-12-08T15:00:00.000Z",
        CheckpointTime: "2026-12-10T15:00:00.000Z",
      },
    ],
    activeLeg: 3,
    hops: [
      {
        fromBonusCode: "A",
        toBonusCode: "B",
        distanceMiles: 12,
        travelTimeMinutes: 18,
      },
    ],
    position: { latitude: 41.05, longitude: -91.05 },
    remainingHops: [
      {
        fromBonusCode: "CURRENT_LOCATION",
        toBonusCode: "A",
        distanceMiles: 4,
        travelTimeMinutes: 7,
      },
    ],
    ...overrides,
  };
}

describe("ride snapshot storage", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns null when window is unavailable (SSR)", () => {
    vi.stubGlobal("window", undefined);
    expect(readRideSnapshot()).toBeNull();
    writeRideSnapshot(snapshot());
    expect(readRideSnapshot()).toBeNull();
  });

  it("round-trips a loaded snapshot including hops", () => {
    const ride = snapshot();
    writeRideSnapshot(ride);
    expect(readRideSnapshot()).toEqual(ride);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      RIDE_SNAPSHOT_STORAGE_KEY,
      expect.stringContaining('"fromBonusCode":"CURRENT_LOCATION"'),
    );
  });

  it("round-trips saved ride settings and still loads older snapshots", () => {
    const ride = snapshot({
      settings: {
        gasMilesToEmpty: 180,
        gasDwellMinutes: 12,
        mealScheduledMinutes: 13 * 60,
        mealDwellMinutes: 30,
        restScheduledMinutes: 21 * 60,
        restDwellMinutes: 300,
        bonusLayoverMinutes: 8,
        gpsRefreshMinutes: 10,
      },
    });
    writeRideSnapshot(ride);
    expect(readRideSnapshot()?.settings?.gasMilesToEmpty).toBe(180);
    writeRideSnapshot(snapshot());
    expect(readRideSnapshot()?.settings).toBeUndefined();
  });

  it("rejects invalid stored JSON and invalid snapshot shapes", () => {
    localStorage.setItem(RIDE_SNAPSHOT_STORAGE_KEY, "{not-json");
    expect(readRideSnapshot()).toBeNull();
    localStorage.setItem(
      RIDE_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({ savedAt: "2026-12-29T00:00:00.000Z", snapshot: { activeLeg: 3 } }),
    );
    expect(readRideSnapshot()).toBeNull();
  });

  it("swallows localStorage read failures", () => {
    const { localStorage: storage } = installMemoryStorage();
    storage.getItem.mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readRideSnapshot()).toBeNull();
  });

  it("swallows localStorage write failures", () => {
    const { localStorage: storage } = installMemoryStorage();
    storage.setItem.mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => writeRideSnapshot(snapshot())).not.toThrow();
  });

  it("matches a saved ride only on the same active leg", () => {
    expect(savedSnapshotMatches(snapshot(), snapshot())).toBe(true);
    expect(savedSnapshotMatches(snapshot({ activeLeg: 4 }), snapshot())).toBe(
      false,
    );
  });
});
