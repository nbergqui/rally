import "server-only";

import {
  chooseDefaultActiveLeg,
  snapshotSchema,
  type Snapshot,
} from "./snapshot";
import { getPrisma } from "./db";
import {
  DEFAULT_RIDE_SETTINGS,
  SETTINGS_ROW_ID,
  rideSettingsFromRow,
  rideSettingsToRow,
} from "./ride-settings";

function decimalToNumber(value: { toNumber(): number } | number | null): number | null {
  if (value == null) return null;
  const number = typeof value === "number" ? value : value.toNumber();
  return Number.isFinite(number) ? number : null;
}

function dateToIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export async function loadSnapshot(
  preferredLeg: number | null = null,
): Promise<Snapshot> {
  const prisma = getPrisma();
  const [bonuses, stops, legs, settingsRow] = await Promise.all([
    prisma.rallyBonuses.findMany({ orderBy: [{ Leg: "asc" }, { Ordinal: "asc" }] }),
    prisma.rallyStop.findMany({ orderBy: [{ Leg: "asc" }, { Ordinal: "asc" }] }),
    prisma.rallyLeg.findMany({ orderBy: { Leg: "asc" } }),
    prisma.rallySettings.upsert({
      where: { SettingsId: SETTINGS_ROW_ID },
      create: {
        SettingsId: SETTINGS_ROW_ID,
        ...rideSettingsToRow(DEFAULT_RIDE_SETTINGS),
      },
      update: {},
    }),
  ]);
  const settings = rideSettingsFromRow(settingsRow);

  const legRows = legs.map((leg) => ({
    LegId: leg.LegId,
    Leg: leg.Leg,
    StartTime: dateToIso(leg.StartTime),
    CheckpointTime: dateToIso(leg.CheckpointTime),
  }));

  const defaultLeg = chooseDefaultActiveLeg(legRows, new Date());
  const activeLeg =
    preferredLeg != null && legRows.some((leg) => leg.Leg === preferredLeg)
      ? preferredLeg
      : (defaultLeg ?? 0);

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
    stops: stops.map((stop) => ({
      StopId: stop.StopId,
      Leg: stop.Leg,
      StopType: stop.StopType,
      Ordinal: stop.Ordinal,
      DwellMinutes: stop.DwellMinutes,
      Visited: stop.Visited,
      ScheduledMinutes: stop.ScheduledMinutes,
    })),
    legs: legRows,
    activeLeg,
    hops: [],
    position: null,
    remainingHops: [],
    settings,
  });
}
