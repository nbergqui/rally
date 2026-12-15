import { describe, expect, it, beforeEach } from "vitest";
import { type Bonus, type Hop, type Snapshot } from "./snapshot";
import {
  DEFAULT_GAS_DWELL_MINUTES,
  DEFAULT_MEAL_DWELL_MINUTES,
  DEFAULT_REST_DWELL_MINUTES,
  insertClockStop,
  legLocalDays,
  localDayTimeToUtc,
  placeGasAlongBonuses,
  recalculateOpsStops,
  resetTempStopIdsForTests,
  routeItemsOnLeg,
} from "./stops";

const LEG = 3;

function bonus(overrides: Partial<Bonus> = {}): Bonus {
  return {
    BonusID: 1,
    BonusCode: "A",
    BonusName: "Alpha",
    Points: 100,
    Latitude: 41.1,
    Longitude: -91.1,
    AvailableHours: null,
    Description: null,
    Leg: LEG,
    Ordinal: 10,
    Include: true,
    Visited: false,
    LayoverMinutes: 5,
    ...overrides,
  };
}

function hop(
  fromBonusCode: string,
  toBonusCode: string,
  travelTimeMinutes: number,
  distanceMiles: number,
): Hop {
  return { fromBonusCode, toBonusCode, travelTimeMinutes, distanceMiles };
}

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    bonuses: [
      bonus({ BonusCode: "START", BonusID: 1, Ordinal: 10, Points: 0 }),
      bonus({
        BonusCode: "MID",
        BonusID: 2,
        Ordinal: 20,
        Latitude: 42,
        Longitude: -90,
      }),
      bonus({
        BonusCode: "END",
        BonusID: 3,
        Ordinal: 30,
        Points: 0,
        Latitude: 43,
        Longitude: -89,
      }),
    ],
    stops: [],
    legs: [
      {
        LegId: 3,
        Leg: LEG,
        StartTime: "2026-12-08T15:00:00.000Z",
        CheckpointTime: "2026-12-10T15:00:00.000Z",
      },
    ],
    activeLeg: LEG,
    hops: [
      hop("START", "MID", 120, 250),
      hop("MID", "END", 120, 250),
    ],
    position: null,
    remainingHops: [],
    ...overrides,
  };
}

describe("placeGasAlongBonuses", () => {
  beforeEach(() => resetTempStopIdsForTests());

  it("inserts gas at first miles-to-empty then every 250 miles", () => {
    const bonuses = snapshot().bonuses;
    const hops = snapshot().hops;
    const nodes = placeGasAlongBonuses(bonuses, hops, 250);
    const types = nodes.map((node) =>
      node.kind === "bonus" ? node.bonus.BonusCode : node.stopType,
    );
    expect(types).toEqual(["START", "gas", "MID", "gas", "END"]);
    expect(
      nodes.filter((node) => node.kind === "stop").every(
        (node) =>
          node.kind === "stop" &&
          node.dwellMinutes === DEFAULT_GAS_DWELL_MINUTES,
      ),
    ).toBe(true);
  });

  it("uses miles-to-empty only for the next gas; later gases use 250", () => {
    const bonuses = [
      bonus({ BonusCode: "A", BonusID: 1, Ordinal: 10 }),
      bonus({
        BonusCode: "B",
        BonusID: 2,
        Ordinal: 20,
        Latitude: 42,
        Longitude: -90,
      }),
      bonus({
        BonusCode: "C",
        BonusID: 3,
        Ordinal: 30,
        Latitude: 43,
        Longitude: -89,
      }),
      bonus({
        BonusCode: "D",
        BonusID: 4,
        Ordinal: 40,
        Points: 0,
        Latitude: 44,
        Longitude: -88,
      }),
    ];
    const hops = [
      hop("A", "B", 60, 200),
      hop("B", "C", 60, 200),
      hop("C", "D", 60, 200),
    ];
    // Markers at 50, 300, 550 from current location (50 then +250 twice).
    const nodes = placeGasAlongBonuses(bonuses, hops, 50, 250);
    const types = nodes.map((node) =>
      node.kind === "bonus" ? node.bonus.BonusCode : node.stopType,
    );
    expect(types).toEqual(["A", "gas", "B", "gas", "C", "gas", "D"]);
  });

  it("never places gas before start or after end", () => {
    const nodes = placeGasAlongBonuses(
      snapshot().bonuses,
      snapshot().hops,
      100,
      250,
    );
    expect(nodes[0]).toMatchObject({ kind: "bonus", bonus: { BonusCode: "START" } });
    expect(nodes[nodes.length - 1]).toMatchObject({
      kind: "bonus",
      bonus: { BonusCode: "END" },
    });
  });

  it("measures the first interval from a GPS remaining hop when present", () => {
    const bonuses = snapshot().bonuses;
    const hops = snapshot().hops;
    // 40 miles to START, then 250 + 250. First gas at 40 (on approach → after START),
    // then at 40+250=290 (on START→MID), then at 540 (on MID→END).
    const remaining = [
      hop("CURRENT_LOCATION", "START", 30, 40),
      hop("START", "MID", 120, 250),
      hop("MID", "END", 120, 250),
    ];
    const nodes = placeGasAlongBonuses(
      bonuses,
      hops,
      40,
      250,
      remaining,
      bonuses,
    );
    const types = nodes.map((node) =>
      node.kind === "bonus" ? node.bonus.BonusCode : node.stopType,
    );
    expect(types).toEqual(["START", "gas", "gas", "MID", "gas", "END"]);
  });
});

describe("meal/rest clock placement", () => {
  it("lists each local calendar day of the leg window", () => {
    const days = legLocalDays(
      "2026-12-08T15:00:00.000Z",
      "2026-12-10T15:00:00.000Z",
      "America/Chicago",
    );
    expect(days.length).toBeGreaterThanOrEqual(2);
    expect(days[0]).toMatch(/^2026-12-0[78]$/);
  });

  it("inserts after the last node whose arrival is at or before the target", () => {
    const bonuses = [
      bonus({ BonusCode: "START", Ordinal: 1, LayoverMinutes: 0 }),
      bonus({
        BonusID: 2,
        BonusCode: "MID",
        Ordinal: 2,
        LayoverMinutes: 0,
        Latitude: 42,
        Longitude: -90,
      }),
      bonus({
        BonusID: 3,
        BonusCode: "END",
        Ordinal: 3,
        LayoverMinutes: 0,
        Latitude: 43,
        Longitude: -89,
      }),
    ];
    const hops = [
      hop("START", "MID", 60, 50),
      hop("MID", "END", 60, 50),
    ];
    const base = bonuses.map((b) => ({ kind: "bonus" as const, bonus: b }));
    const reference = new Date("2026-12-08T15:00:00.000Z");
    // Target 90 minutes after start → after MID arrival (60) but before END (120)
    const target = new Date(reference.getTime() + 90 * 60 * 1000);
    const nodes = insertClockStop(
      base,
      hops,
      reference,
      target,
      "meal",
      DEFAULT_MEAL_DWELL_MINUTES,
      12 * 60,
    );
    const labels = nodes.map((node) =>
      node.kind === "bonus" ? node.bonus.BonusCode : node.stopType,
    );
    expect(labels).toEqual(["START", "MID", "meal", "END"]);
  });
});

describe("recalculateOpsStops", () => {
  beforeEach(() => resetTempStopIdsForTests());

  it("builds gas, meal, and rest and renumbers ordinals", () => {
    const result = recalculateOpsStops(snapshot(), 250);
    expect(result.stops.some((stop) => stop.StopType === "gas")).toBe(true);
    expect(result.stops.some((stop) => stop.StopType === "meal")).toBe(true);
    expect(result.stops.some((stop) => stop.StopType === "rest")).toBe(true);
    expect(
      result.stops
        .filter((stop) => stop.StopType === "meal")
        .every((stop) => stop.DwellMinutes === DEFAULT_MEAL_DWELL_MINUTES),
    ).toBe(true);
    expect(
      result.stops
        .filter((stop) => stop.StopType === "rest")
        .every((stop) => stop.DwellMinutes === DEFAULT_REST_DWELL_MINUTES),
    ).toBe(true);
    expect(result.bonusOrdinals.map((row) => row.BonusCode)).toEqual([
      "START",
      "MID",
      "END",
    ]);
    const applied = {
      ...snapshot(),
      stops: result.stops,
      bonuses: snapshot().bonuses.map((b) => {
        const update = result.bonusOrdinals.find(
          (row) => row.BonusCode === b.BonusCode,
        );
        return update ? { ...b, Ordinal: update.Ordinal } : b;
      }),
    };
    const items = routeItemsOnLeg(applied);
    const first = items[0];
    const last = items[items.length - 1];
    expect(first.kind).toBe("bonus");
    expect(last.kind).toBe("bonus");
    if (first.kind === "bonus") expect(first.bonus.BonusCode).toBe("START");
    if (last.kind === "bonus") expect(last.bonus.BonusCode).toBe("END");
  });
});

describe("localDayTimeToUtc", () => {
  it("resolves noon Chicago on a known day", () => {
    const instant = localDayTimeToUtc("2026-12-08", 12 * 60, "America/Chicago");
    // 12:00 CT in December is UTC-6 → 18:00Z
    expect(instant.toISOString()).toBe("2026-12-08T18:00:00.000Z");
  });
});
