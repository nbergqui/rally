import { describe, expect, it } from "vitest";
import {
  cushionLabel,
  eta,
  etaForRouteItem,
  estimateGasEta,
  formatHopTime,
  glance,
  gpsMissingReasonFromCode,
  gpsMissingReasonLabel,
  legWindow,
  plannedRemainingFromUnvisited,
  remainingMinutes,
  stopRoute,
  totalMinutes,
} from "./cushion";
import { type Bonus, type Hop, type Snapshot } from "./snapshot";
import { opsStopTitle, stopKey } from "./stops";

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
    Ordinal: 1,
    Include: true,
    Visited: false,
    LayoverMinutes: 0,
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
    bonuses: [],
    stops: [],
    legs: [
      {
        LegId: 1,
        Leg: 1,
        StartTime: "2026-01-01T00:00:00.000Z",
        CheckpointTime: "2026-01-02T00:00:00.000Z",
      },
      {
        LegId: 2,
        Leg: 2,
        StartTime: "2026-01-02T00:00:00.000Z",
        CheckpointTime: "2026-01-03T00:00:00.000Z",
      },
      {
        LegId: 3,
        Leg: LEG,
        StartTime: "2026-12-08T15:00:00.000Z",
        CheckpointTime: "2026-12-10T15:00:00.000Z",
      },
    ],
    activeLeg: LEG,
    hops: [],
    position: null,
    remainingHops: [],
    ...overrides,
  };
}

const beforeStart = new Date("2026-12-08T14:00:00.000Z");
const during = new Date("2026-12-08T16:00:00.000Z");
const afterCheckpoint = new Date("2026-12-10T16:00:00.000Z");

describe("leg window", () => {
  const leg = snapshot();

  it("uses the full window when the start is still ahead", () => {
    expect(legWindow(leg, beforeStart)).toEqual({
      timeLeft: "48h 0m",
      referenceTime: "2026-12-08T15:00:00.000Z",
    });
  });

  it("counts from now after the start, without padding", () => {
    expect(legWindow(leg, during)?.timeLeft).toBe("47h 0m");
  });

  it("clamps to zero after the checkpoint", () => {
    expect(legWindow(leg, afterCheckpoint)?.timeLeft).toBe("0h 0m");
  });

  it("reads the leg the way the current header does, by position in the ordered list", () => {
    const view = glance(leg, during);
    expect(view?.legNumber).toBe(3);
    expect(view?.timeLeft).toBe("47h 0m");
  });
});

describe("cushion", () => {
  const ride = snapshot({
    bonuses: [
      bonus({ BonusCode: "A", Ordinal: 1, Points: 1000, LayoverMinutes: 30 }),
      bonus({
        BonusID: 2,
        BonusCode: "B",
        Ordinal: 2,
        Points: 2000,
        LayoverMinutes: 10,
        Latitude: 42,
        Longitude: -90,
      }),
    ],
    position: { latitude: 40, longitude: -91 },
    remainingHops: [hop("CURRENT_LOCATION", "A", 60, 40.2), hop("A", "B", 90.4, 80.4)],
    hops: [hop("A", "B", 90.4, 80.4)],
  });

  it("adds a layover at every unvisited stop, including the last", () => {
    expect(remainingMinutes(ride)).toBe(Math.round(60 + 90.4 + 30 + 10));
  });

  it("pads the cushion and stays green at zero or better", () => {
    const label = cushionLabel(ride, during);
    const timeLeft = 47 * 60;
    const remaining = remainingMinutes(ride);
    const diff = timeLeft - remaining;
    const hours = Math.floor(Math.abs(diff) / 60);
    const minutes = Math.abs(diff) % 60;
    expect(label).toEqual({
      label: `+${hours.toString().padStart(2, "0")}h ${minutes.toString().padStart(2, "0")}m`,
      ahead: true,
    });
  });

  it("turns red when the ride no longer fits", () => {
    const late = snapshot({
      ...ride,
      remainingHops: [hop("CURRENT_LOCATION", "A", 47 * 60 + 5, 10)],
      bonuses: [bonus({ LayoverMinutes: 0, Points: 100 })],
    });
    expect(cushionLabel(late, during)).toEqual({
      label: "-00h 05m",
      ahead: false,
    });
  });

  it("leaves visited stops out of remaining points and in the total", () => {
    const visited = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", Points: 100, Visited: true, LayoverMinutes: 5 }),
        bonus({ BonusID: 2, BonusCode: "B", Points: 250, Ordinal: 2 }),
      ],
      hops: [hop("A", "B", 10, 3)],
    });
    const view = glance(visited, during);
    expect(view?.remainingPoints).toBe(250);
    expect(view?.totalPoints).toBe(350);
    expect(view?.nextStop?.kind).toBe("bonus");
    if (view?.nextStop?.kind === "bonus") {
      expect(view.nextStop.bonus.BonusCode).toBe("B");
    }
  });

  it("keeps Next as the next bonus even when an ops stop is earlier in the list", () => {
    const ride = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", Ordinal: 10, Points: 100, LayoverMinutes: 0 }),
        bonus({
          BonusID: 2,
          BonusCode: "B",
          Ordinal: 30,
          Points: 200,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 1,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 5,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
      position: { latitude: 40, longitude: -91 },
      remainingHops: [hop("CURRENT_LOCATION", "A", 60, 40)],
      hops: [hop("A", "B", 90, 80)],
    });
    const view = glance(ride, during);
    expect(view?.nextStop?.kind).toBe("bonus");
    if (view?.nextStop?.kind === "bonus") {
      expect(view.nextStop.bonus.BonusCode).toBe("A");
    }
  });

  it("adds unvisited ops-stop dwell into remaining and drops it when visited", () => {
    const withStop = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", Ordinal: 1, Points: 100, LayoverMinutes: 0 }),
      ],
      stops: [
        {
          StopId: 1,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 5,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
      position: { latitude: 40, longitude: -91 },
      remainingHops: [hop("CURRENT_LOCATION", "A", 60, 40)],
      hops: [],
    });
    expect(remainingMinutes(withStop)).toBe(70);
    const visited = snapshot({
      ...withStop,
      stops: [{ ...withStop.stops[0], Visited: true }],
    });
    expect(remainingMinutes(visited)).toBe(60);
  });
});

describe("stop detail", () => {
  const ride = snapshot({
    bonuses: [
      bonus({
        BonusCode: "A",
        Ordinal: 1,
        Visited: true,
        LayoverMinutes: 5,
      }),
      bonus({
        BonusID: 2,
        BonusCode: "B",
        Ordinal: 2,
        LayoverMinutes: 15,
        Latitude: 42,
        Longitude: -90,
      }),
      bonus({
        BonusID: 3,
        BonusCode: "C",
        Ordinal: 3,
        LayoverMinutes: 20,
        Latitude: 43,
        Longitude: -89,
      }),
    ],
    position: { latitude: 40, longitude: -91 },
    hops: [hop("A", "B", 10, 10.2), hop("B", "C", 20, 20.4)],
    remainingHops: [
      hop("CURRENT_LOCATION", "B", 5, 5.4),
      hop("B", "C", 25, 25.6),
    ],
  });

  it("uses the remaining chain for every unvisited hop after a visit (GPS→first, then unvisited→unvisited)", () => {
    expect(stopRoute(ride, "B")).toEqual({
      distanceMiles: 5,
      travelTimeMinutes: 5,
      runningDistanceMiles: 5,
      runningTravelTimeMinutes: 5,
    });
    // Must use remaining B→C (25), not planned A→B / B→C mix (20).
    expect(stopRoute(ride, "C")).toEqual({
      distanceMiles: 26,
      travelTimeMinutes: 25,
      runningDistanceMiles: 31,
      runningTravelTimeMinutes: 45,
    });
  });

  it("does not invent from-previous miles out of a visited stop when GPS is missing", () => {
    const parked = { ...ride, position: null, remainingHops: [] };
    // First unvisited has no inbound hop from another unvisited bonus.
    expect(stopRoute(parked, "B")).toBeNull();
    // Later hops still use planned unvisited→unvisited (B→C), not A→B.
    expect(stopRoute(parked, "C")).toMatchObject({
      travelTimeMinutes: 20,
      distanceMiles: 20,
      runningDistanceMiles: 20,
      runningTravelTimeMinutes: 35,
    });
  });

  it("before any visit, uses remaining hops end-to-end when GPS is loaded", () => {
    const fresh = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          Ordinal: 1,
          LayoverMinutes: 5,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusID: 2,
          BonusCode: "B",
          Ordinal: 2,
          LayoverMinutes: 15,
          Latitude: 42,
          Longitude: -90,
        }),
        bonus({
          BonusID: 3,
          BonusCode: "C",
          Ordinal: 3,
          LayoverMinutes: 20,
          Latitude: 43,
          Longitude: -89,
        }),
      ],
      position: { latitude: 40, longitude: -91 },
      hops: [hop("A", "B", 10, 10.2), hop("B", "C", 20, 20.4)],
      remainingHops: [
        hop("CURRENT_LOCATION", "A", 8, 8.2),
        hop("A", "B", 12, 12.4),
        hop("B", "C", 22, 22.6),
      ],
    });
    expect(stopRoute(fresh, "A")).toEqual({
      distanceMiles: 8,
      travelTimeMinutes: 8,
      runningDistanceMiles: 8,
      runningTravelTimeMinutes: 8,
    });
    expect(stopRoute(fresh, "B")).toEqual({
      distanceMiles: 12,
      travelTimeMinutes: 12,
      runningDistanceMiles: 21,
      runningTravelTimeMinutes: 25,
    });
    expect(stopRoute(fresh, "C")).toEqual({
      distanceMiles: 23,
      travelTimeMinutes: 22,
      runningDistanceMiles: 43,
      runningTravelTimeMinutes: 62,
    });
  });

  it("folds ops dwell into running totals on the remaining chain", () => {
    const withGas = {
      ...ride,
      stops: [
        {
          StopId: 1,
          Leg: LEG,
          StopType: "gas" as const,
          // Same ordinal as B → sorts after the bonus (tie-break).
          Ordinal: 2,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
    };
    // Unvisited order: B, gas, C. Running at C = GPS→B + layover B + dwell gas + B→C.
    expect(stopRoute(withGas, "C")).toEqual({
      distanceMiles: 26,
      travelTimeMinutes: 25,
      runningDistanceMiles: 31,
      runningTravelTimeMinutes: 55,
    });
  });

  it("projects the ETA from the leg start before the leg opens", () => {
    const arrival = eta(ride, "B", new Date("2026-12-08T14:00:00.000Z"));
    expect(arrival?.toISOString()).toBe("2026-12-08T15:05:00.000Z");
  });

  it("pads hop times", () => {
    expect(formatHopTime(5)).toBe("00h 05m");
  });
});

describe("meal/rest display ETA (previous Included departure)", () => {
  it("is previous bonus ETA + that bonus’s layover", () => {
    // A at 15:00, layover 10 → meal at 15:10. Rest same rule after B.
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 10,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 30,
          LayoverMinutes: 5,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 2,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 20,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 60, 100)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(eta(ride, "A", now)?.toISOString()).toBe("2026-12-08T15:00:00.000Z");
    expect(etaForRouteItem(ride, stopKey(2), now)?.toISOString()).toBe(
      "2026-12-08T15:10:00.000Z",
    );
  });

  it("is previous ops ETA + that stop’s dwell (gas then meal)", () => {
    // Gas at 40 min after A (15:40). Meal = gas ETA + 10 dwell → 15:50.
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 40,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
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
          Ordinal: 30,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(estimateGasEta(ride, stopKey(1), now, 40)?.toISOString()).toBe(
      "2026-12-08T15:40:00.000Z",
    );
    expect(etaForRouteItem(ride, stopKey(2), now, 40)?.toISOString()).toBe(
      "2026-12-08T15:50:00.000Z",
    );
  });

  it("uses the same previous-item rule for rest stops", () => {
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 40,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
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
          StopType: "rest",
          Ordinal: 30,
          DwellMinutes: 360,
          Visited: false,
          ScheduledMinutes: 22 * 60 + 30,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(estimateGasEta(ride, stopKey(1), now, 90)?.toISOString()).toBe(
      "2026-12-08T16:30:00.000Z",
    );
    expect(etaForRouteItem(ride, stopKey(2), now, 90)?.toISOString()).toBe(
      "2026-12-08T16:40:00.000Z",
    );
  });

  it("keeps list order when meal sits above gas (meal dwell feeds gas clock)", () => {
    // Meal = A departure 15:00. Gas = A dep + 40 min + meal dwell 45 → 16:25.
    // No clamp of gas/bonus up to the meal clock.
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 40,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 2,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 20,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
        {
          StopId: 1,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 30,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    const mealEta = etaForRouteItem(ride, stopKey(2), now, 40);
    const gasEta = estimateGasEta(ride, stopKey(1), now, 40);
    expect(mealEta?.toISOString()).toBe("2026-12-08T15:00:00.000Z");
    expect(gasEta?.toISOString()).toBe("2026-12-08T16:25:00.000Z");
    expect(mealEta && gasEta && mealEta.getTime() <= gasEta.getTime()).toBe(
      true,
    );
  });

  it("does not let meal/rest ETA clocks change bonus ETAs or remaining", () => {
    const withMeal = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 40,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 2,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 20,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const withoutMeal = snapshot({
      ...withMeal,
      stops: [],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    // Bonus B includes meal dwell in the prefix (dwell field), so with-meal B is later.
    expect(eta(withMeal, "B", now)?.toISOString()).toBe(
      "2026-12-08T17:45:00.000Z",
    );
    expect(eta(withoutMeal, "B", now)?.toISOString()).toBe(
      "2026-12-08T17:00:00.000Z",
    );
    // Calling the meal clock must not mutate remaining / bonus math.
    const before = remainingMinutes(withMeal);
    const bBefore = eta(withMeal, "B", now)?.toISOString();
    etaForRouteItem(withMeal, stopKey(2), now);
    expect(remainingMinutes(withMeal)).toBe(before);
    expect(eta(withMeal, "B", now)?.toISOString()).toBe(bBefore);
  });

  it("updates meal title period when the stop is listed under a later previous item", () => {
    // After A (15:00Z = 09:00 CT) → Breakfast. After B (17:00Z + 0 layover =
    // 11:00 CT) → Lunch. Schedule stays 12:00 Lunch either way; title follows ETA.
    const afterA = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 40,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 2,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 20,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const afterB = snapshot({
      ...afterA,
      stops: [
        {
          ...afterA.stops[0],
          Ordinal: 50,
        },
      ],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    const zone = "America/Chicago";
    const etaAfterA = etaForRouteItem(afterA, stopKey(2), now);
    const etaAfterB = etaForRouteItem(afterB, stopKey(2), now);
    expect(etaAfterA?.toISOString()).toBe("2026-12-08T15:00:00.000Z");
    expect(etaAfterB?.toISOString()).toBe("2026-12-08T17:00:00.000Z");
    expect(
      opsStopTitle(afterA.stops[0], { arrival: etaAfterA, timeZone: zone }),
    ).toBe("Meal - Breakfast");
    expect(
      opsStopTitle(afterB.stops[0], { arrival: etaAfterB, timeZone: zone }),
    ).toBe("Meal - Lunch");
  });

  it("returns no meal clock when the previous row has no display ETA", () => {
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: null,
          Longitude: null,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 30,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 2,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 20,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
      ],
      hops: [hop("A", "B", 60, 100)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(eta(ride, "A", now)).toBeNull();
    expect(etaForRouteItem(ride, stopKey(2), now)).toBeNull();
  });
});

describe("estimateGasEta (display-only)", () => {
  it("uses hop mph from prev bonus to the planned miles marker", () => {
    // A→B: 120 miles in 120 min → 60 mph. Gas at 60 miles to empty on that hop.
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 30,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 7,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 20,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(eta(ride, "A", now)?.toISOString()).toBe("2026-12-08T15:00:00.000Z");
    // 60 miles at 60 mph → 60 minutes after A
    expect(estimateGasEta(ride, stopKey(7), now, 60)?.toISOString()).toBe(
      "2026-12-08T16:00:00.000Z",
    );
  });

  it("adds unvisited ops dwells strictly between the previous bonus and the gas", () => {
    // Meal above gas: gas = A dep + 40 min travel + 45 meal dwell → 16:25.
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 40,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 2,
          Leg: LEG,
          StopType: "meal",
          Ordinal: 20,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
        {
          StopId: 7,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 30,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(estimateGasEta(ride, stopKey(7), now, 40)?.toISOString()).toBe(
      "2026-12-08T16:25:00.000Z",
    );
  });

  it("does not add a meal listed after the gas into the gas clock", () => {
    const withMealAfter = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          BonusID: 1,
          Ordinal: 10,
          LayoverMinutes: 0,
          Latitude: 41,
          Longitude: -91,
        }),
        bonus({
          BonusCode: "B",
          BonusID: 2,
          Ordinal: 40,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 7,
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
          Ordinal: 30,
          DwellMinutes: 45,
          Visited: false,
          ScheduledMinutes: 12 * 60,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 120, 120)],
    });
    const gasOnly = snapshot({
      ...withMealAfter,
      stops: withMealAfter.stops.filter((stop) => stop.StopType === "gas"),
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(estimateGasEta(withMealAfter, stopKey(7), now, 40)?.toISOString()).toBe(
      estimateGasEta(gasOnly, stopKey(7), now, 40)?.toISOString(),
    );
  });

  it("does not change remaining minutes (gas ETA is display-only)", () => {
    const withGas = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", Ordinal: 10, LayoverMinutes: 0 }),
        bonus({
          BonusID: 2,
          BonusCode: "B",
          Ordinal: 30,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      stops: [
        {
          StopId: 7,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 20,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
      hops: [hop("A", "B", 60, 100)],
    });
    const withoutEtaCall = remainingMinutes(withGas);
    estimateGasEta(withGas, stopKey(7), during, 50);
    expect(remainingMinutes(withGas)).toBe(withoutEtaCall);
  });
});

describe("honest GPS failure", () => {
  it("maps geolocation error codes to short reasons", () => {
    expect(gpsMissingReasonFromCode(null)).toBe("unsupported");
    expect(gpsMissingReasonFromCode(1)).toBe("denied");
    expect(gpsMissingReasonFromCode(2)).toBe("unavailable");
    expect(gpsMissingReasonFromCode(3)).toBe("timeout");
    expect(gpsMissingReasonFromCode(99)).toBe("unknown");
    expect(gpsMissingReasonLabel("denied")).toBe("permission denied");
    expect(gpsMissingReasonLabel("timeout")).toBe("timed out");
  });

  it("keeps remaining and cushion known when GPS is present", () => {
    const withGps = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", Ordinal: 1, Points: 100, LayoverMinutes: 10 }),
        bonus({
          BonusID: 2,
          BonusCode: "B",
          Ordinal: 2,
          Points: 200,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      position: { latitude: 40, longitude: -91 },
      remainingHops: [
        hop("CURRENT_LOCATION", "A", 60, 40),
        hop("A", "B", 90, 80),
      ],
      hops: [hop("A", "B", 90, 80)],
    });
    const view = glance(withGps, during, "denied");
    expect(view?.gpsOk).toBe(true);
    if (!view || !view.gpsOk) throw new Error("expected GPS glance");
    expect(view.remainingMiles).toBe(120);
    expect(view.remainingTime).toBe("2h 40m");
    expect(view.cushion).toMatch(/^\+/);
    expect(view.cushionAhead).toBe(true);
  });

  it("marks remaining and cushion unknown when GPS is missing and stops remain", () => {
    const noGps = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", Ordinal: 1, Points: 400, LayoverMinutes: 15 }),
        bonus({
          BonusID: 2,
          BonusCode: "B",
          Ordinal: 2,
          Points: 100,
          LayoverMinutes: 10,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      hops: [hop("A", "B", 100, 50)],
      position: null,
      remainingHops: [],
    });
    const view = glance(noGps, during, "timeout");
    expect(view).toMatchObject({
      gpsOk: false,
      gpsReason: "timeout",
      gpsReasonLabel: "timed out",
      remainingPoints: 500,
      totalMiles: 50,
      totalTime: "2h 5m",
      totalPoints: 500,
    });
    if (!view || view.gpsOk) throw new Error("expected no-GPS glance");
    expect(view.staleFix).toBeNull();
    expect(view.planFromNext).toEqual({
      miles: 50,
      time: "2h 5m",
    });
  });

  it("uses a stored position for remaining while still marking no live GPS", () => {
    const stale = snapshot({
      bonuses: [
        bonus({ BonusCode: "A", Ordinal: 1, Points: 100, LayoverMinutes: 10 }),
        bonus({
          BonusID: 2,
          BonusCode: "B",
          Ordinal: 2,
          Points: 200,
          LayoverMinutes: 0,
          Latitude: 42,
          Longitude: -90,
        }),
      ],
      position: { latitude: 40, longitude: -91 },
      remainingHops: [
        hop("CURRENT_LOCATION", "A", 60, 40),
        hop("A", "B", 90, 80),
      ],
      hops: [hop("A", "B", 90, 80)],
    });
    const view = glance(stale, during, {
      gpsMissingReason: "denied",
      liveGps: false,
    });
    expect(view?.gpsOk).toBe(false);
    if (!view || view.gpsOk) throw new Error("expected no-GPS glance");
    expect(view.gpsReasonLabel).toBe("permission denied");
    expect(view.planFromNext).toBeNull();
    expect(view.staleFix).toEqual({
      remainingMiles: 120,
      remainingTime: "2h 40m",
      cushion: expect.stringMatching(/^\+/),
      cushionAhead: true,
    });
  });

  it("sums only hops between unvisited stops for plan-from-next", () => {
    const ride = snapshot({
      bonuses: [
        bonus({
          BonusCode: "START",
          Ordinal: 1,
          Visited: true,
          LayoverMinutes: 0,
          Points: 0,
        }),
        bonus({
          BonusID: 2,
          BonusCode: "A",
          Ordinal: 2,
          LayoverMinutes: 15,
          Points: 100,
          Latitude: 42,
          Longitude: -90,
        }),
        bonus({
          BonusID: 3,
          BonusCode: "B",
          Ordinal: 3,
          LayoverMinutes: 10,
          Points: 200,
          Latitude: 43,
          Longitude: -89,
        }),
      ],
      hops: [
        hop("START", "A", 30, 20),
        hop("A", "B", 90.4, 80.4),
      ],
      position: null,
      remainingHops: [],
    });
    expect(plannedRemainingFromUnvisited(ride)).toEqual({
      minutes: Math.round(90.4 + 15 + 10),
      miles: Math.round(80.4),
    });
    const view = glance(ride, during, "denied");
    expect(view?.gpsOk).toBe(false);
    if (!view || view.gpsOk) throw new Error("expected no-GPS glance");
    expect(view.planFromNext).toEqual({
      miles: 80,
      time: "1h 55m",
    });
    expect(view.gpsReasonLabel).toBe("permission denied");
  });

  it("treats remaining as known zero when nothing is left, even without GPS", () => {
    const done = snapshot({
      bonuses: [
        bonus({
          BonusCode: "A",
          Visited: true,
          Points: 100,
          LayoverMinutes: 5,
        }),
      ],
      position: null,
      remainingHops: [],
      hops: [],
    });
    const view = glance(done, during, "unavailable");
    expect(view?.gpsOk).toBe(true);
    if (!view || !view.gpsOk) throw new Error("expected known remaining");
    expect(view.remainingMiles).toBe(0);
    expect(view.remainingTime).toBe("0h 0m");
    expect(view.remainingPoints).toBe(0);
    expect(view.cushionAhead).toBe(true);
  });
});
