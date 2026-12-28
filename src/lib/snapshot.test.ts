import { describe, expect, it } from "vitest";
import {
  activeLegRecord,
  availableOnLeg,
  canMoveDown,
  canMoveUp,
  chooseDefaultActiveLeg,
  gpsHopRequest,
  includedOnLeg,
  moveBonus,
  plannedHopRequests,
  remainingBonusHopRequests,
  remainingHopRequests,
  setActiveLeg,
  setInclude,
  setLayover,
  setPosition,
  setVisited,
  type Bonus,
  type Leg,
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

  it("keeps the ordinal when a bonus is included or removed", () => {
    const included = setInclude(start, "SIDE", true);
    expect(included.bonuses.find((item) => item.BonusCode === "SIDE")).toMatchObject({
      Include: true,
      Ordinal: 50,
    });
    const removed = setInclude(included, "MID", false);
    expect(removed.bonuses.find((item) => item.BonusCode === "MID")).toMatchObject({
      Include: false,
      Ordinal: 10,
    });
    expect(includedOnLeg(removed).map((item) => item.BonusCode)).toEqual([
      "START",
      "SIDE",
      "END",
    ]);
    expect(availableOnLeg(removed).map((item) => item.BonusCode)).toEqual([
      "MID",
    ]);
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

  it("leaves the visited flag set when the bonus is excluded", () => {
    const visitedStart = setVisited(start, "START", true);
    const visitedMid = setVisited(visitedStart, "MID", true);
    const excluded = setInclude(visitedMid, "MID", false);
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
