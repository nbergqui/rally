import { describe, expect, it, beforeEach } from "vitest";
import {
  setStopVisited,
  setVisited,
  type Bonus,
  type Hop,
  type OpsStop,
  type Snapshot,
} from "./snapshot";
import {
  bonusKey,
  coordsForRouteItem,
  DEFAULT_GAS_DWELL_MINUTES,
  DEFAULT_MEAL_DWELL_MINUTES,
  DEFAULT_REST_DWELL_MINUTES,
  flankingBonuses,
  insertClockStop,
  legLocalDays,
  localDayTimeToUtc,
  mealPeriodFromDate,
  mealPeriodFromLocalMinutes,
  opsStopTitle,
  placeGasAlongBonuses,
  recalculateOpsStops,
  resetTempStopIdsForTests,
  restPeriodFromDate,
  restPeriodFromLocalMinutes,
  canMoveRouteItem,
  moveRouteItem,
  routeItemsOnLeg,
  stopKey,
  visitControlFor,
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

describe("visitControlFor (in-order Visit / Return)", () => {
  it("shows Visit on next unvisited and Return on last visited, including ops", () => {
    const ride = snapshot({
      stops: [
        {
          StopId: 1,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 15,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
    });
    expect(visitControlFor(ride, bonusKey("START"))).toBe("visit");
    expect(visitControlFor(ride, stopKey(1))).toBeNull();
    expect(visitControlFor(ride, bonusKey("MID"))).toBeNull();

    const afterStart = setVisited(ride, "START", true);
    expect(visitControlFor(afterStart, bonusKey("START"))).toBe("return");
    expect(visitControlFor(afterStart, stopKey(1))).toBe("visit");
    expect(visitControlFor(afterStart, bonusKey("MID"))).toBeNull();

    const afterGas = setStopVisited(afterStart, 1, true);
    expect(visitControlFor(afterGas, bonusKey("START"))).toBeNull();
    expect(visitControlFor(afterGas, stopKey(1))).toBe("return");
    expect(visitControlFor(afterGas, bonusKey("MID"))).toBe("visit");
  });
});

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

  it("reads gas, meal, and rest defaults from snapshot settings", () => {
    const result = recalculateOpsStops(
      snapshot({
        settings: {
          gasMilesToEmpty: 200,
          gasDwellMinutes: 12,
          mealScheduledMinutes: 13 * 60,
          mealDwellMinutes: 30,
          restScheduledMinutes: 21 * 60,
          restDwellMinutes: 300,
          bonusLayoverMinutes: 8,
          gpsRefreshMinutes: 10,
        },
      }),
      200,
    );
    const gas = result.stops.filter((stop) => stop.StopType === "gas");
    const meals = result.stops.filter((stop) => stop.StopType === "meal");
    const rests = result.stops.filter((stop) => stop.StopType === "rest");
    expect(gas.length).toBeGreaterThan(0);
    expect(gas.every((stop) => stop.DwellMinutes === 12)).toBe(true);
    expect(meals.every((stop) => stop.DwellMinutes === 30)).toBe(true);
    expect(meals.every((stop) => stop.ScheduledMinutes === 13 * 60)).toBe(true);
    expect(rests.every((stop) => stop.DwellMinutes === 300)).toBe(true);
    expect(rests.every((stop) => stop.ScheduledMinutes === 21 * 60)).toBe(true);
  });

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

  it("rebuilds gas but leaves a moved meal in place relative to bonuses", () => {
    // Meal sits between START and MID (user moved it earlier than clock placement).
    const withMeal = snapshot({
      bonuses: [
        bonus({ BonusCode: "START", BonusID: 1, Ordinal: 10, Points: 0 }),
        bonus({
          BonusCode: "MID",
          BonusID: 2,
          Ordinal: 30,
          Latitude: 42,
          Longitude: -90,
        }),
        bonus({
          BonusCode: "END",
          BonusID: 3,
          Ordinal: 40,
          Points: 0,
          Latitude: 43,
          Longitude: -89,
        }),
      ],
      stops: [
        {
          StopId: 99,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 20,
          DwellMinutes: 55,
          Visited: true,
          ScheduledMinutes: 12 * 60,
        },
      ],
    });
    const result = recalculateOpsStops(withMeal, 250);
    const meals = result.stops.filter((stop) => stop.StopType === "meal");
    expect(meals).toHaveLength(1);
    expect(meals[0]).toMatchObject({
      StopId: 99,
      DwellMinutes: 55,
      Visited: true,
      ScheduledMinutes: 12 * 60,
    });
    // Any existing meal/rest blocks seeding — no rests added either.
    expect(result.stops.some((stop) => stop.StopType === "rest")).toBe(false);
    const applied = {
      ...withMeal,
      stops: result.stops,
      bonuses: withMeal.bonuses.map((b) => {
        const update = result.bonusOrdinals.find(
          (row) => row.BonusCode === b.BonusCode,
        );
        return update ? { ...b, Ordinal: update.Ordinal } : b;
      }),
    };
    const labels = routeItemsOnLeg(applied).map((item) =>
      item.kind === "bonus" ? item.bonus.BonusCode : item.stop.StopType,
    );
    const mealAt = labels.indexOf("meal");
    const startAt = labels.indexOf("START");
    const midAt = labels.indexOf("MID");
    expect(mealAt).toBeGreaterThan(startAt);
    expect(mealAt).toBeLessThan(midAt);
  });

  it("does not add or change meal/rest when any already exist", () => {
    const withOneMeal = snapshot({
      stops: [
        {
          StopId: 42,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 25,
          DwellMinutes: 55,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
      ],
    });
    const result = recalculateOpsStops(withOneMeal, 250);
    const meals = result.stops.filter((stop) => stop.StopType === "meal");
    const rests = result.stops.filter((stop) => stop.StopType === "rest");
    expect(meals).toHaveLength(1);
    expect(meals[0]).toMatchObject({
      StopId: 42,
      DwellMinutes: 55,
      ScheduledMinutes: 12 * 60,
    });
    expect(rests).toHaveLength(0);
    expect(result.stops.some((stop) => stop.StopType === "gas")).toBe(true);
  });

  it("does not seed meals when only a rest already exists", () => {
    const withRest = snapshot({
      stops: [
        {
          StopId: 7,
          Leg: LEG,
          StopType: "rest",
          Ordinal: 25,
          DwellMinutes: 300,
          Visited: false,
          ScheduledMinutes: 22 * 60 + 30,
        },
      ],
    });
    const result = recalculateOpsStops(withRest, 250);
    expect(result.stops.filter((stop) => stop.StopType === "meal")).toHaveLength(
      0,
    );
    expect(result.stops.filter((stop) => stop.StopType === "rest")).toEqual([
      expect.objectContaining({
        StopId: 7,
        DwellMinutes: 300,
        ScheduledMinutes: 22 * 60 + 30,
      }),
    ]);
  });
});

describe("localDayTimeToUtc", () => {
  it("resolves noon Chicago on a known day", () => {
    const instant = localDayTimeToUtc("2026-12-08", 12 * 60, "America/Chicago");
    // 12:00 CT in December is UTC-6 → 18:00Z
    expect(instant.toISOString()).toBe("2026-12-08T18:00:00.000Z");
  });
});

describe("meal period and title", () => {
  it("maps local minutes to Breakfast / Lunch / Dinner windows", () => {
    expect(mealPeriodFromLocalMinutes(2 * 60)).toBe("Breakfast");
    expect(mealPeriodFromLocalMinutes(9 * 60 + 59)).toBe("Breakfast");
    expect(mealPeriodFromLocalMinutes(10 * 60)).toBe("Lunch");
    expect(mealPeriodFromLocalMinutes(15 * 60 + 59)).toBe("Lunch");
    expect(mealPeriodFromLocalMinutes(16 * 60)).toBe("Dinner");
    expect(mealPeriodFromLocalMinutes(1 * 60 + 59)).toBe("Dinner");
  });

  it("classifies from a wall-clock date in a zone", () => {
    // 2026-12-08 12:00 CT = 18:00Z → Lunch
    expect(
      mealPeriodFromDate(new Date("2026-12-08T18:00:00.000Z"), "America/Chicago"),
    ).toBe("Lunch");
    // 2026-12-08 17:00 CT = 23:00Z → Dinner
    expect(
      mealPeriodFromDate(new Date("2026-12-08T23:00:00.000Z"), "America/Chicago"),
    ).toBe("Dinner");
    // 2026-12-08 07:00 CT = 13:00Z → Breakfast
    expect(
      mealPeriodFromDate(new Date("2026-12-08T13:00:00.000Z"), "America/Chicago"),
    ).toBe("Breakfast");
  });

  it("titles meals from the display ETA so reorder updates the period", () => {
    const meal: OpsStop = {
      StopId: 1,
      Leg: LEG,
      StopType: "meal",
      Ordinal: 20,
      DwellMinutes: 30,
      Visited: false,
      ScheduledMinutes: 12 * 60,
    };
    // No arrival → schedule (12:00) → Lunch.
    expect(opsStopTitle(meal)).toBe("Meal - Lunch");
    // Display ETA in Dinner window wins over schedule Lunch.
    expect(
      opsStopTitle(meal, {
        arrival: new Date("2026-12-08T23:00:00.000Z"),
        timeZone: "America/Chicago",
      }),
    ).toBe("Meal - Dinner");
    // Reorder into Breakfast window updates the title.
    expect(
      opsStopTitle(meal, {
        arrival: new Date("2026-12-08T13:00:00.000Z"),
        timeZone: "America/Chicago",
      }),
    ).toBe("Meal - Breakfast");
    expect(
      opsStopTitle({
        ...meal,
        ScheduledMinutes: null,
      }),
    ).toBe("Meal - Lunch");
    expect(
      opsStopTitle({
        ...meal,
        StopType: "gas",
        ScheduledMinutes: null,
      }),
    ).toBe("Gas");
  });
});

describe("rest period and title", () => {
  it("maps local minutes to Early / Late with 10am and 10pm cutovers", () => {
    expect(restPeriodFromLocalMinutes(10 * 60)).toBe("Early");
    expect(restPeriodFromLocalMinutes(21 * 60 + 59)).toBe("Early");
    expect(restPeriodFromLocalMinutes(22 * 60)).toBe("Late");
    expect(restPeriodFromLocalMinutes(9 * 60 + 59)).toBe("Late");
  });

  it("classifies from a wall-clock date in a zone", () => {
    // 2026-12-08 15:00 CT = 21:00Z → Early
    expect(
      restPeriodFromDate(new Date("2026-12-08T21:00:00.000Z"), "America/Chicago"),
    ).toBe("Early");
    // 2026-12-08 22:30 CT = 2026-12-09T04:30Z → Late
    expect(
      restPeriodFromDate(new Date("2026-12-09T04:30:00.000Z"), "America/Chicago"),
    ).toBe("Late");
    // 2026-12-08 08:00 CT = 14:00Z → Late (before 10am cutover)
    expect(
      restPeriodFromDate(new Date("2026-12-08T14:00:00.000Z"), "America/Chicago"),
    ).toBe("Late");
  });

  it("titles rests from the display ETA so reorder updates the period", () => {
    const rest: OpsStop = {
      StopId: 1,
      Leg: LEG,
      StopType: "rest",
      Ordinal: 40,
      DwellMinutes: 360,
      Visited: false,
      ScheduledMinutes: 22 * 60 + 30,
    };
    // No arrival → schedule (22:30) → Late.
    expect(opsStopTitle(rest)).toBe("Rest - Late");
    // Display ETA in Early window wins over schedule Late.
    expect(
      opsStopTitle(rest, {
        arrival: new Date("2026-12-08T21:00:00.000Z"),
        timeZone: "America/Chicago",
      }),
    ).toBe("Rest - Early");
    // Back into Late window updates the title again.
    expect(
      opsStopTitle(rest, {
        arrival: new Date("2026-12-09T04:30:00.000Z"),
        timeZone: "America/Chicago",
      }),
    ).toBe("Rest - Late");
  });
});

describe("flanking bonuses and meal coords", () => {
  it("skips gas/rest when finding bonuses around a meal", () => {
    const ride = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", BonusID: 1, Ordinal: 10 }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 30,
          Latitude: 42,
          Longitude: -90,
        }),
        bonus({
          BonusCode: "C",
          BonusID: 3,
          Ordinal: 50,
          Points: 0,
          Latitude: 44,
          Longitude: -88,
        }),
      ],
      stops: [
        {
          StopId: 1,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 20,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
        {
          StopId: 2,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 40,
          DwellMinutes: 30,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
        {
          StopId: 3,
          Leg: LEG,
          StopType: "rest",
          Ordinal: 45,
          DwellMinutes: 240,
          Visited: false,
          ScheduledMinutes: 22 * 60,
        },
      ],
      hops: [hop("A", "B", 60, 100), hop("B", "C", 60, 100)],
    });
    const mealKey = stopKey(2);
    expect(flankingBonuses(ride, mealKey)).toEqual({
      prev: expect.objectContaining({ BonusCode: "B" }),
      next: expect.objectContaining({ BonusCode: "C" }),
    });
    const mealItem = routeItemsOnLeg(ride).find((item) => item.key === mealKey);
    expect(mealItem?.kind).toBe("stop");
    if (!mealItem || mealItem.kind !== "stop") throw new Error("meal missing");
    expect(coordsForRouteItem(ride, mealItem)).toEqual({
      latitude: 43,
      longitude: -89,
    });
  });
});

describe("route item reordering", () => {
  it("lets the first bonus move down past a tied gas stop", () => {
    const ride = snapshot({
      bonuses: [
        bonus({ BonusCode: "START", BonusID: 1, Ordinal: 1, Points: 0 }),
        bonus({ BonusCode: "MID", BonusID: 2, Ordinal: 10 }),
        bonus({ BonusCode: "END", BonusID: 3, Ordinal: 999, Points: 0 }),
      ],
      stops: [
        {
          StopId: 1,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 1,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
    });
    expect(routeItemsOnLeg(ride).map((item) => item.key)).toEqual([
      "bonus:START",
      "stop:1",
      "bonus:MID",
      "bonus:END",
    ]);
    expect(canMoveRouteItem(ride, "bonus:START", "down")).toBe(true);
    const moved = moveRouteItem(ride, "bonus:START", "down");
    expect(routeItemsOnLeg(moved).map((item) => item.key)).toEqual([
      "stop:1",
      "bonus:START",
      "bonus:MID",
      "bonus:END",
    ]);
    const midAheadOfStart = moveRouteItem(
      moveRouteItem(ride, "bonus:MID", "up"),
      "bonus:MID",
      "up",
    );
    expect(routeItemsOnLeg(midAheadOfStart).map((item) => item.key)[0]).toBe(
      "bonus:MID",
    );
  });
});
