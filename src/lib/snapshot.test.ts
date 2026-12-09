import { describe, expect, it } from "vitest";
import {
  ACTIVE_LEG,
  availableOnLeg,
  canMoveDown,
  canMoveUp,
  includedOnLeg,
  moveBonus,
  plannedHopRequests,
  remainingHopRequests,
  setInclude,
  setLayover,
  setPosition,
  setVisited,
  type Bonus,
  type Snapshot,
} from "./snapshot";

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
    Leg: ACTIVE_LEG,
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
        Leg: ACTIVE_LEG,
        StartTime: "2026-12-08T15:00:00.000Z",
        CheckpointTime: "2026-12-10T15:00:00.000Z",
      },
    ],
    activeLeg: ACTIVE_LEG,
    hops: [],
    position: null,
    remainingHops: [],
  };
}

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
    const visited = setVisited(start, "MID", true);
    const excluded = setInclude(visited, "MID", false);
    const bonus = excluded.bonuses.find((item) => item.BonusCode === "MID");
    expect(bonus).toMatchObject({ Include: false, Visited: true });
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
});
