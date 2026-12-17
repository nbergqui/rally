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
import { stopKey } from "./stops";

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

  it("uses the GPS hop for the first unvisited stop and the planned hop after that", () => {
    expect(stopRoute(ride, "B")).toEqual({
      distanceMiles: 5,
      travelTimeMinutes: 5,
      runningDistanceMiles: 5,
      runningTravelTimeMinutes: 5,
    });
    expect(stopRoute(ride, "C")).toEqual({
      distanceMiles: 20,
      travelTimeMinutes: 20,
      runningDistanceMiles: 26,
      runningTravelTimeMinutes: 40,
    });
  });

  it("uses the planned chain for every hop when GPS is missing", () => {
    const parked = { ...ride, position: null, remainingHops: [] };
    expect(stopRoute(parked, "B")?.travelTimeMinutes).toBe(10);
    expect(stopRoute(parked, "C")).toMatchObject({
      travelTimeMinutes: 20,
      runningTravelTimeMinutes: 45,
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

describe("meal/rest halfway ETA", () => {
  function midwayRide(stopType: "meal" | "rest", stopId: number) {
    return snapshot({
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
          LayoverMinutes: 10,
          Latitude: 42,
          Longitude: -90,
        }),
        bonus({
          BonusCode: "C",
          BonusID: 3,
          Ordinal: 50,
          LayoverMinutes: 0,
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
          StopId: stopId,
          Leg: LEG,
          StopType: stopType,
          Ordinal: 40,
          DwellMinutes: stopType === "meal" ? 30 : 360,
          Visited: false,
          ScheduledMinutes: stopType === "meal" ? 12 * 60 : 22 * 60 + 30,
        },
      ],
      hops: [
        hop("START_PAD", "A", 0, 0),
        hop("A", "B", 60, 100),
        hop("B", "C", 60, 100),
      ],
    });
  }

  it("is halfway along the prev→next bonus hop for meals, skipping gas neighbors", () => {
    const ride = midwayRide("meal", 2);
    const now = new Date("2026-12-08T14:00:00.000Z");
    // A at start, gas dwell 10, hop A→B 60 → B at 16:10Z; + layover 10 + half of B→C (30)
    expect(eta(ride, "B", now)?.toISOString()).toBe("2026-12-08T16:10:00.000Z");
    expect(etaForRouteItem(ride, stopKey(2), now)?.toISOString()).toBe(
      "2026-12-08T16:50:00.000Z",
    );
  });

  it("uses the same halfway rule for rest stops", () => {
    const ride = midwayRide("rest", 3);
    const now = new Date("2026-12-08T14:00:00.000Z");
    expect(etaForRouteItem(ride, stopKey(3), now)?.toISOString()).toBe(
      "2026-12-08T16:50:00.000Z",
    );
  });

  it("adds earlier gas dwell on the same hop and never lands before that gas", () => {
    // A→B is 120 miles / 120 min. Miles-to-empty 40 places gas at 40 miles
    // (40 min). Meal halfway is 60 min, plus the 10 min gas dwell → 70 min.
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
    expect(eta(ride, "A", now)?.toISOString()).toBe("2026-12-08T15:00:00.000Z");
    expect(estimateGasEta(ride, stopKey(1), now, 40)?.toISOString()).toBe(
      "2026-12-08T15:40:00.000Z",
    );
    expect(etaForRouteItem(ride, stopKey(2), now, 40)?.toISOString()).toBe(
      "2026-12-08T16:10:00.000Z",
    );
  });

  it("does not let a meal ETA move the gas ETA", () => {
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
    const withoutMeal = snapshot({
      ...ride,
      stops: ride.stops.filter((stop) => stop.StopType === "gas"),
    });
    expect(estimateGasEta(ride, stopKey(1), now, 40)?.toISOString()).toBe(
      estimateGasEta(withoutMeal, stopKey(1), now, 40)?.toISOString(),
    );
  });

  it("holds a meal until after a gas that is past the hop midpoint", () => {
    // Gas at 90 miles (90 min) is after the 60 min midpoint, but it is listed
    // before the meal, so the meal waits for that gas plus its dwell.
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

  it("keeps a meal before a gas that follows it on the same hop", () => {
    // Moved above the gas. Full-hop midpoint would be 60 min (16:00), which
    // is after the gas at 40 min (15:40). Place the meal halfway from A to
    // that gas instead.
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
    const gasEta = estimateGasEta(ride, stopKey(1), now, 40);
    const mealEta = etaForRouteItem(ride, stopKey(2), now, 40);
    expect(gasEta?.toISOString()).toBe("2026-12-08T15:40:00.000Z");
    expect(mealEta?.toISOString()).toBe("2026-12-08T15:20:00.000Z");
    expect(mealEta && gasEta && mealEta.getTime() < gasEta.getTime()).toBe(
      true,
    );
  });

  it("stays before the gas underneath even when the hop midpoint is later", () => {
    // 400 miles in 400 min. First gas at 50 miles (15:50). Hop midpoint is
    // 200 min (18:20), after that gas. Meal is listed first.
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
          Ordinal: 50,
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
          ScheduledMinutes: 18 * 60,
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
        {
          StopId: 3,
          Leg: LEG,
          StopType: "gas",
          Ordinal: 40,
          DwellMinutes: 10,
          Visited: false,
          ScheduledMinutes: null,
        },
      ],
      hops: [hop("START_PAD", "A", 0, 0), hop("A", "B", 400, 400)],
    });
    const now = new Date("2026-12-08T14:00:00.000Z");
    const gasEta = estimateGasEta(ride, stopKey(1), now, 50);
    const mealEta = etaForRouteItem(ride, stopKey(2), now, 50);
    expect(gasEta?.toISOString()).toBe("2026-12-08T15:50:00.000Z");
    expect(mealEta?.toISOString()).toBe("2026-12-08T15:25:00.000Z");
    expect(mealEta && gasEta && mealEta.getTime() < gasEta.getTime()).toBe(
      true,
    );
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
