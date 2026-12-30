import { describe, expect, it } from "vitest";
import {
  activeLegRecord,
  addClockStop,
  availableOnLeg,
  canMoveDown,
  canMoveUp,
  chooseDefaultActiveLeg,
  gpsHopRequest,
  includedOnLeg,
  legHasStarted,
  moveBonus,
  nextTempStopId,
  plannedHopRequests,
  remainingBonusHopRequests,
  remainingHopRequests,
  applyBonusLayoverDefault,
  replaceCreatedStop,
  setActiveLeg,
  setInclude,
  setLayover,
  setRideSettings,
  setPosition,
  setVisited,
  type Bonus,
  type Leg,
  type OpsStop,
  type Snapshot,
} from "./snapshot";

const LEG = 3;

function bonus(overrides: Partial<Bonus> = {}): Bonus {
  return {
    BonusID: 1,
    BonusCode: "A",
    BonusName: "Alpha",
    Points: 100,
    Latitude: 41.1,
    Longitude: -91.1,
    AvailableHours: "9-5",
    Description: "A stop",
    Leg: LEG,
    Ordinal: 1,
    Include: true,
    Visited: false,
    LayoverMinutes: 0,
    ...overrides,
  };
}

function snapshot(bonuses: Bonus[]): Snapshot {
  return {
    bonuses,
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
  };
}

function leg(
  number: number,
  start: string | null,
  checkpoint: string | null,
): Leg {
  return {
    LegId: number,
    Leg: number,
    StartTime: start,
    CheckpointTime: checkpoint,
  };
}

describe("chooseDefaultActiveLeg", () => {
  const eastCoast = [
    leg(3, "2026-12-08T15:00:00.000Z", "2026-12-10T15:00:00.000Z"),
    leg(4, "2026-12-11T15:00:00.000Z", "2026-12-13T15:00:00.000Z"),
    leg(103, "2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z"),
  ];

  it("picks the leg whose window contains now", () => {
    expect(
      chooseDefaultActiveLeg(eastCoast, new Date("2026-12-09T12:00:00.000Z")),
    ).toBe(3);
    expect(
      chooseDefaultActiveLeg(eastCoast, new Date("2026-12-12T12:00:00.000Z")),
    ).toBe(4);
  });

  it("picks the nearest upcoming when none are active", () => {
    expect(
      chooseDefaultActiveLeg(eastCoast, new Date("2026-12-07T12:00:00.000Z")),
    ).toBe(3);
    expect(
      chooseDefaultActiveLeg(eastCoast, new Date("2026-12-10T16:00:00.000Z")),
    ).toBe(4);
  });

  it("falls back to the highest leg number when all windows are past", () => {
    expect(
      chooseDefaultActiveLeg(eastCoast, new Date("2026-12-20T12:00:00.000Z")),
    ).toBe(103);
  });

  it("ignores legs with missing times for current/upcoming rules", () => {
    const mixed = [
      leg(3, null, null),
      leg(4, "2026-12-11T15:00:00.000Z", "2026-12-13T15:00:00.000Z"),
      leg(103, null, "not-a-date"),
    ];
    expect(
      chooseDefaultActiveLeg(mixed, new Date("2026-12-12T12:00:00.000Z")),
    ).toBe(4);
    expect(
      chooseDefaultActiveLeg(mixed, new Date("2026-12-20T12:00:00.000Z")),
    ).toBe(103);
  });

  it("returns null when there are no legs", () => {
    expect(chooseDefaultActiveLeg([], new Date())).toBeNull();
  });
});

describe("active leg helpers", () => {
  it("looks up the active leg by number, not array index", () => {
    const odd = snapshot([]);
    odd.legs = [
      leg(3, "2026-12-08T15:00:00.000Z", "2026-12-10T15:00:00.000Z"),
      leg(4, "2026-12-11T15:00:00.000Z", "2026-12-13T15:00:00.000Z"),
      leg(103, "2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z"),
    ];
    odd.activeLeg = 103;
    expect(activeLegRecord(odd)?.Leg).toBe(103);
  });

  it("clears hops when switching legs and ignores unknown numbers", () => {
    const start = snapshot([bonus()]);
    start.hops = [
      {
        fromBonusCode: "A",
        toBonusCode: "B",
        distanceMiles: 10,
        travelTimeMinutes: 20,
      },
    ];
    start.remainingHops = start.hops;
    const next = setActiveLeg(start, 2);
    expect(next.activeLeg).toBe(2);
    expect(next.hops).toEqual([]);
    expect(next.remainingHops).toEqual([]);
    expect(setActiveLeg(start, 99)).toBe(start);
    expect(setActiveLeg(start, LEG)).toBe(start);
  });
});

describe("snapshot edits", () => {
  const start = snapshot([
    bonus({ BonusCode: "START", BonusName: "Start", Ordinal: 1, Points: 0 }),
    bonus({
      BonusID: 2,
      BonusCode: "MID",
      BonusName: "Middle",
      Ordinal: 10,
      Points: 500,
      LayoverMinutes: 10,
    }),
    bonus({
      BonusID: 3,
      BonusCode: "END",
      BonusName: "End",
      Ordinal: 999,
      Points: 0,
    }),
    bonus({
      BonusID: 4,
      BonusCode: "SIDE",
      BonusName: "Side",
      Ordinal: 50,
      Include: false,
      Points: 200,
    }),
  ]);

  const beforeStart = new Date("2026-12-08T14:59:59.000Z");
  const atStart = new Date("2026-12-08T15:00:00.000Z");
  const afterStart = new Date("2026-12-08T15:00:01.000Z");

  it("does not reshuffle saved included order on read", () => {
    expect(includedOnLeg(start).map((item) => [item.BonusCode, item.Ordinal])).toEqual([
      ["START", 1],
      ["MID", 10],
      ["END", 999],
    ]);
  });

  it("appends a newly included bonus before the leg start and keeps exclude ordinals", () => {
    expect(legHasStarted(start, beforeStart)).toBe(false);
    const included = setInclude(start, "SIDE", true, beforeStart);
    expect(included.bonuses.find((item) => item.BonusCode === "SIDE")).toMatchObject({
      Include: true,
      Ordinal: 1000,
    });
    expect(includedOnLeg(included).map((item) => item.BonusCode)).toEqual([
      "START",
      "MID",
      "END",
      "SIDE",
    ]);
    const removed = setInclude(included, "MID", false, beforeStart);
    expect(removed.bonuses.find((item) => item.BonusCode === "MID")).toMatchObject({
      Include: false,
      Ordinal: 10,
    });
    expect(includedOnLeg(removed).map((item) => item.BonusCode)).toEqual([
      "START",
      "END",
      "SIDE",
    ]);
    expect(availableOnLeg(removed).map((item) => item.BonusCode)).toEqual([
      "MID",
    ]);
  });

  it("places a newly included bonus first at or after the leg start", () => {
    expect(legHasStarted(start, atStart)).toBe(true);
    expect(legHasStarted(start, afterStart)).toBe(true);
    const included = setInclude(start, "SIDE", true, atStart);
    expect(included.bonuses.find((item) => item.BonusCode === "SIDE")).toMatchObject({
      Include: true,
      Ordinal: 0,
    });
    expect(includedOnLeg(included).map((item) => item.BonusCode)).toEqual([
      "SIDE",
      "START",
      "MID",
      "END",
    ]);
    expect(
      includedOnLeg(setInclude(start, "SIDE", true, afterStart)).map(
        (item) => item.BonusCode,
      ),
    ).toEqual(["SIDE", "START", "MID", "END"]);
  });

  it("uses ops-stop ordinals when placing a new include at either end", () => {
    const withStops = snapshot([
      bonus({ BonusCode: "START", Ordinal: 10, Points: 0 }),
      bonus({ BonusID: 2, BonusCode: "END", Ordinal: 30, Points: 0 }),
      bonus({
        BonusID: 4,
        BonusCode: "SIDE",
        Ordinal: 50,
        Include: false,
      }),
    ]);
    withStops.stops = [
      {
        StopId: 1,
        Leg: LEG,
        StopType: "gas",
        Ordinal: 5,
        DwellMinutes: 10,
        Visited: false,
        ScheduledMinutes: null,
      },
      {
        StopId: 2,
        Leg: LEG,
        StopType: "rest",
        Ordinal: 40,
        DwellMinutes: 360,
        Visited: false,
        ScheduledMinutes: 22 * 60,
      },
    ];
    expect(
      setInclude(withStops, "SIDE", true, beforeStart).bonuses.find(
        (item) => item.BonusCode === "SIDE",
      )?.Ordinal,
    ).toBe(41);
    expect(
      setInclude(withStops, "SIDE", true, afterStart).bonuses.find(
        (item) => item.BonusCode === "SIDE",
      )?.Ordinal,
    ).toBe(4);
  });

  it("does not move a bonus that is already included", () => {
    const again = setInclude(start, "MID", true, afterStart);
    expect(again.bonuses.find((item) => item.BonusCode === "MID")).toMatchObject({
      Include: true,
      Ordinal: 10,
    });
  });

  it("stores ride settings on the snapshot", () => {
    const start = snapshot([bonus()]);
    const next = setRideSettings(start, {
      gasMilesToEmpty: 180,
      gasDwellMinutes: 12,
      mealScheduledMinutes: 13 * 60,
      mealDwellMinutes: 30,
      restScheduledMinutes: 21 * 60,
      restDwellMinutes: 300,
      bonusLayoverMinutes: 8,
      gpsRefreshMinutes: 10,
    });
    expect(next.settings?.gasMilesToEmpty).toBe(180);
    expect(next.settings?.gpsRefreshMinutes).toBe(10);
  });

  it("applies the bonus layover default to included bonuses on the active leg", () => {
    const start = snapshot([
      bonus({ BonusCode: "A", Include: true, LayoverMinutes: 5 }),
      bonus({ BonusCode: "B", Include: false, LayoverMinutes: 5 }),
      bonus({ BonusCode: "C", Leg: 1, Include: true, LayoverMinutes: 5 }),
    ]);
    const next = applyBonusLayoverDefault(start, 8);
    expect(next.bonuses.find((item) => item.BonusCode === "A")?.LayoverMinutes).toBe(8);
    expect(next.bonuses.find((item) => item.BonusCode === "B")?.LayoverMinutes).toBe(5);
    expect(next.bonuses.find((item) => item.BonusCode === "C")?.LayoverMinutes).toBe(5);
  });

  it("stores a negative layover as zero", () => {
    const next = setLayover(start, "MID", -15);
    expect(next.bonuses.find((item) => item.BonusCode === "MID")?.LayoverMinutes).toBe(0);
  });

  it("swaps ordinals with the included neighbor and does not renumber", () => {
    expect(canMoveUp(start, "START")).toBe(false);
    expect(canMoveDown(start, "END")).toBe(false);
    const next = moveBonus(start, "MID", "up");
    const codes = includedOnLeg(next).map((item) => [
      item.BonusCode,
      item.Ordinal,
    ]);
    expect(codes).toEqual([
      ["MID", 1],
      ["START", 10],
      ["END", 999],
    ]);
    expect(moveBonus(start, "START", "up")).toBe(start);
    expect(moveBonus(start, "END", "down")).toBe(start);
  });

  it("lets the first included bonus move down and another bonus move ahead of it", () => {
    expect(canMoveDown(start, "START")).toBe(true);
    expect(canMoveUp(start, "MID")).toBe(true);
    const startDown = moveBonus(start, "START", "down");
    expect(includedOnLeg(startDown).map((item) => item.BonusCode)).toEqual([
      "MID",
      "START",
      "END",
    ]);
    const midAhead = moveBonus(start, "MID", "up");
    expect(includedOnLeg(midAhead).map((item) => item.BonusCode)).toEqual([
      "MID",
      "START",
      "END",
    ]);
    const endUp = moveBonus(start, "END", "up");
    expect(includedOnLeg(endUp).map((item) => item.BonusCode)).toEqual([
      "START",
      "END",
      "MID",
    ]);
  });

  it("still reorders when the first bonus shares an ordinal with its neighbor", () => {
    const tied = snapshot([
      bonus({ BonusCode: "START", Ordinal: 1, Points: 0 }),
      bonus({ BonusID: 2, BonusCode: "MID", Ordinal: 1 }),
      bonus({ BonusID: 3, BonusCode: "END", Ordinal: 999, Points: 0 }),
    ]);
    expect(includedOnLeg(tied).map((item) => item.BonusCode)).toEqual([
      "MID",
      "START",
      "END",
    ]);
    const firstDown = moveBonus(tied, "MID", "down");
    expect(includedOnLeg(firstDown).map((item) => item.BonusCode)).toEqual([
      "START",
      "MID",
      "END",
    ]);
    const startAhead = moveBonus(tied, "START", "up");
    expect(includedOnLeg(startAhead).map((item) => item.BonusCode)).toEqual([
      "START",
      "MID",
      "END",
    ]);
  });

  it("leaves the visited flag set when the bonus is excluded", () => {
    const visitedStart = setVisited(start, "START", true);
    const visitedMid = setVisited(visitedStart, "MID", true);
    const excluded = setInclude(visitedMid, "MID", false, beforeStart);
    const bonus = excluded.bonuses.find((item) => item.BonusCode === "MID");
    expect(bonus).toMatchObject({ Include: false, Visited: true });
  });

  it("only marks visited in included order (next unvisited)", () => {
    expect(setVisited(start, "MID", true)).toBe(start);
    const afterStart = setVisited(start, "START", true);
    expect(
      afterStart.bonuses.find((item) => item.BonusCode === "START")?.Visited,
    ).toBe(true);
    expect(setVisited(afterStart, "END", true)).toBe(afterStart);
    const afterMid = setVisited(afterStart, "MID", true);
    expect(
      afterMid.bonuses.find((item) => item.BonusCode === "MID")?.Visited,
    ).toBe(true);
  });

  it("only clears visited on the last visited item", () => {
    const both = setVisited(setVisited(start, "START", true), "MID", true);
    expect(setVisited(both, "START", false)).toBe(both);
    const clearedMid = setVisited(both, "MID", false);
    expect(
      clearedMid.bonuses.find((item) => item.BonusCode === "MID")?.Visited,
    ).toBe(false);
    expect(
      clearedMid.bonuses.find((item) => item.BonusCode === "START")?.Visited,
    ).toBe(true);
  });

  it("builds planned hops from included bonuses and remaining hops from unvisited ones", () => {
    const withPosition = setPosition(setVisited(start, "START", true), {
      latitude: 41.2,
      longitude: -91.2,
    });
    expect(plannedHopRequests(withPosition).map((hop) => hop.toBonusCode)).toEqual([
      "MID",
      "END",
    ]);
    expect(remainingHopRequests(start)).toEqual([]);
    expect(
      remainingHopRequests(withPosition).map((hop) => [
        hop.fromBonusCode,
        hop.toBonusCode,
      ]),
    ).toEqual([
      ["CURRENT_LOCATION", "MID"],
      ["MID", "END"],
    ]);
  });

  it("splits the remaining chain into the GPS hop and GPS-independent bonus hops", () => {
    const visited = setVisited(start, "START", true);
    expect(gpsHopRequest(visited)).toBeNull();
    expect(
      remainingBonusHopRequests(visited).map((hop) => [
        hop.fromBonusCode,
        hop.toBonusCode,
      ]),
    ).toEqual([["MID", "END"]]);

    const withPosition = setPosition(visited, { latitude: 41.2, longitude: -91.2 });
    expect(gpsHopRequest(withPosition)).toMatchObject({
      fromBonusCode: "CURRENT_LOCATION",
      toBonusCode: "MID",
      startLatitude: 41.2,
      startLongitude: -91.2,
    });
    expect(remainingHopRequests(withPosition)).toEqual([
      gpsHopRequest(withPosition),
      ...remainingBonusHopRequests(withPosition),
    ]);
  });
});

describe("addClockStop", () => {
  const start = snapshot([
    bonus({ BonusCode: "START", BonusID: 1, Ordinal: 10, Points: 0 }),
    bonus({ BonusCode: "END", BonusID: 2, Ordinal: 30, Points: 0 }),
  ]);

  it("appends a meal after the last included item using default meal settings", () => {
    const next = addClockStop(start, "meal", -1);
    expect(next.stops).toHaveLength(1);
    expect(next.stops[0]).toMatchObject({
      StopId: -1,
      Leg: LEG,
      StopType: "meal",
      Ordinal: 31,
      DwellMinutes: 45,
      Visited: false,
      ScheduledMinutes: 12 * 60,
    });
  });

  it("appends a rest using the current rest defaults from settings", () => {
    const withSettings: Snapshot = {
      ...start,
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
    };
    const next = addClockStop(withSettings, "rest", -2);
    expect(next.stops[0]).toMatchObject({
      StopType: "rest",
      Ordinal: 31,
      DwellMinutes: 300,
      ScheduledMinutes: 21 * 60,
    });
  });

  it("places a later add after an existing stop at the end of the route", () => {
    const withMeal = addClockStop(start, "meal", -1);
    const next = addClockStop(withMeal, "rest", -2);
    expect(next.stops.map((stop) => [stop.StopType, stop.Ordinal])).toEqual([
      ["meal", 31],
      ["rest", 32],
    ]);
  });

  it("does not change existing gas stops", () => {
    const gas: OpsStop = {
      StopId: 9,
      Leg: LEG,
      StopType: "gas",
      Ordinal: 20,
      DwellMinutes: 10,
      Visited: false,
      ScheduledMinutes: null,
    };
    const withGas = { ...start, stops: [gas] };
    const next = addClockStop(withGas, "meal", -1);
    expect(next.stops.find((stop) => stop.StopId === 9)).toEqual(gas);
    expect(next.stops).toHaveLength(2);
  });

  it("uses a temporary id below existing stop ids", () => {
    expect(nextTempStopId(start)).toBe(-1);
    expect(nextTempStopId(addClockStop(start, "meal", -1))).toBe(-2);
  });

  it("replaces the temporary id with the saved stop", () => {
    const added = addClockStop(start, "meal", -1);
    const saved: OpsStop = { ...added.stops[0], StopId: 44 };
    const committed = replaceCreatedStop(added, -1, saved);
    expect(committed.stops).toEqual([saved]);
  });
});
