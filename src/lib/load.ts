import "server-only";

import { ACTIVE_LEG, snapshotSchema, type Snapshot } from "./snapshot";
import { getPrisma } from "./db";

function decimalToNumber(value: { toNumber(): number } | number | null): number | null {
  if (value == null) return null;
  const number = typeof value === "number" ? value : value.toNumber();
  return Number.isFinite(number) ? number : null;
}

function dateToIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export async function loadSnapshot(): Promise<Snapshot> {
  const prisma = getPrisma();
  const [bonuses, legs] = await Promise.all([
    prisma.rallyBonuses.findMany({ orderBy: [{ Leg: "asc" }, { Ordinal: "asc" }] }),
    prisma.rallyLeg.findMany({ orderBy: { Leg: "asc" } }),
  ]);

  return snapshotSchema.parse({
    bonuses: bonuses.map((bonus) => ({
      BonusID: bonus.BonusID,
      BonusCode: bonus.BonusCode,
      BonusName: bonus.BonusName,
      Points: bonus.Points,
      Latitude: decimalToNumber(bonus.Latitude),
      Longitude: decimalToNumber(bonus.Longitude),
      AvailableHours: bonus.AvailableHours,
      Description: bonus.Description,
      Leg: bonus.Leg,
      Ordinal: bonus.Ordinal,
      Include: bonus.Include,
      Visited: bonus.Visited,
      LayoverMinutes: bonus.LayoverMinutes,
    })),
    legs: legs.map((leg) => ({
      LegId: leg.LegId,
      Leg: leg.Leg,
      StartTime: dateToIso(leg.StartTime),
      CheckpointTime: dateToIso(leg.CheckpointTime),
    })),
    activeLeg: ACTIVE_LEG,
    hops: [],
    position: null,
    remainingHops: [],
  });
}
