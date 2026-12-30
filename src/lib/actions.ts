"use server";

import { z } from "zod";
import { getPrisma } from "./db";
import {
  latestRiderPositionOrderBy,
  positionFromRiderRow,
} from "./rider-position";
import { deleteDirectionsCache, getGpsRefreshHops, getHops } from "./routes";
import {
  POSITION_FLUSH_BATCH_SIZE,
  positionFixSchema,
} from "./position-fix";
import { savePositionFixes } from "./position-history";
import {
  CURRENT_LOCATION,
  hopRequestSchema,
  STOP_TYPES,
  stopSchema,
  type Hop,
  type OpsStop,
  type Position,
} from "./snapshot";
import {
  SETTINGS_ROW_ID,
  normalizeRideSettings,
  rideSettingsFromRow,
  rideSettingsSchema,
  rideSettingsToRow,
  type RideSettings,
} from "./ride-settings";

const bonusCodeSchema = z.string().min(1);

export async function fetchHops(input: unknown): Promise<Hop[]> {
  const requests = z.array(hopRequestSchema).parse(input);
  return getHops(requests);
}

const gpsRefreshHopsSchema = z.object({
  live: hopRequestSchema
    .refine((request) => request.fromBonusCode === CURRENT_LOCATION, {
      message: "Only the current-location hop may call Azure Maps",
    })
    .nullable(),
  cachedOnly: z.array(hopRequestSchema),
});

/** GPS refresh: Azure only for current location -> next; everything else cache-only. */
export async function fetchGpsRefreshHops(input: unknown): Promise<Hop[]> {
  const { live, cachedOnly } = gpsRefreshHopsSchema.parse(input);
  return getGpsRefreshHops(live, cachedOnly);
}

/** Delete every cached directions row. Returns how many were removed. */
export async function clearDirectionsCache(): Promise<number> {
  return deleteDirectionsCache();
}

/** Save the singleton ride defaults. Every device reads the same row. */
export async function persistSettings(input: unknown): Promise<RideSettings> {
  const settings = normalizeRideSettings(rideSettingsSchema.parse(input));
  const row = await getPrisma().rallySettings.upsert({
    where: { SettingsId: SETTINGS_ROW_ID },
    create: {
      SettingsId: SETTINGS_ROW_ID,
      ...rideSettingsToRow(settings),
    },
    update: rideSettingsToRow(settings),
  });
  return rideSettingsFromRow(row);
}

/** Set layover on every included bonus on a leg to the current default. */
export async function persistLayoverForLeg(
  leg: number,
  layoverMinutes: number,
): Promise<void> {
  const parsed = z
    .object({
      leg: z.number().int(),
      layoverMinutes: z.number().int().min(0),
    })
    .parse({
      leg,
      layoverMinutes: Math.max(0, Math.round(layoverMinutes)),
    });
  await getPrisma().rallyBonuses.updateMany({
    where: { Leg: parsed.leg, Include: true },
    data: { LayoverMinutes: parsed.layoverMinutes },
  });
}

export async function loadLastKnownPosition(): Promise<Position | null> {
  const row = await getPrisma().rallyRiderPosition.findFirst({
    orderBy: latestRiderPositionOrderBy,
  });
  if (!row) return null;
  return positionFromRiderRow(row);
}

const positionFixesSchema = z
  .array(positionFixSchema)
  .max(POSITION_FLUSH_BATCH_SIZE);

export async function persistPositionFixes(input: unknown): Promise<void> {
  const fixes = positionFixesSchema.parse(input);
  await savePositionFixes(fixes);
}

export async function persistInclude(
  bonusCode: string,
  include: boolean,
  ordinal?: number,
) {
  const parsed = z
    .object({
      bonusCode: bonusCodeSchema,
      include: z.boolean(),
      ordinal: z.number().int().optional(),
    })
    .parse({ bonusCode, include, ordinal });
  const result = await getPrisma().rallyBonuses.updateMany({
    where: { BonusCode: parsed.bonusCode },
    data:
      parsed.ordinal != null
        ? { Include: parsed.include, Ordinal: parsed.ordinal }
        : { Include: parsed.include },
  });
  if (result.count === 0) throw new Error("Bonus not found");
}

export async function persistVisited(bonusCode: string, visited: boolean) {
  const parsed = z
    .object({ bonusCode: bonusCodeSchema, visited: z.boolean() })
    .parse({ bonusCode, visited });
  const result = await getPrisma().rallyBonuses.updateMany({
    where: { BonusCode: parsed.bonusCode },
    data: { Visited: parsed.visited },
  });
  if (result.count === 0) throw new Error("Bonus not found");
}

export async function persistLayover(bonusCode: string, layoverMinutes: number) {
  const parsed = z
    .object({
      bonusCode: bonusCodeSchema,
      layoverMinutes: z.number().int().min(0),
    })
    .parse({ bonusCode, layoverMinutes: Math.max(0, Math.round(layoverMinutes)) });
  const result = await getPrisma().rallyBonuses.updateMany({
    where: { BonusCode: parsed.bonusCode },
    data: { LayoverMinutes: parsed.layoverMinutes },
  });
  if (result.count === 0) throw new Error("Bonus not found");
}

const ordinalUpdateSchema = z.array(
  z.object({
    BonusCode: bonusCodeSchema,
    Ordinal: z.number().int(),
  }),
);

export async function persistOrdinals(
  updates: { BonusCode: string; Ordinal: number }[],
) {
  const parsed = ordinalUpdateSchema.parse(updates);
  const prisma = getPrisma();
  await prisma.$transaction(
    parsed.map((update) =>
      prisma.rallyBonuses.updateMany({
        where: { BonusCode: update.BonusCode },
        data: { Ordinal: update.Ordinal },
      }),
    ),
  );
}

const stopIdSchema = z.number().int();

export async function persistStopVisited(stopId: number, visited: boolean) {
  const parsed = z
    .object({ stopId: stopIdSchema, visited: z.boolean() })
    .parse({ stopId, visited });
  const result = await getPrisma().rallyStop.updateMany({
    where: { StopId: parsed.stopId },
    data: { Visited: parsed.visited },
  });
  if (result.count === 0) throw new Error("Stop not found");
}

export async function persistStopDwell(stopId: number, dwellMinutes: number) {
  const parsed = z
    .object({
      stopId: stopIdSchema,
      dwellMinutes: z.number().int().min(0),
    })
    .parse({
      stopId,
      dwellMinutes: Math.max(0, Math.round(dwellMinutes)),
    });
  const result = await getPrisma().rallyStop.updateMany({
    where: { StopId: parsed.stopId },
    data: { DwellMinutes: parsed.dwellMinutes },
  });
  if (result.count === 0) throw new Error("Stop not found");
}

export async function persistStopScheduled(
  stopId: number,
  scheduledMinutes: number,
) {
  const parsed = z
    .object({
      stopId: stopIdSchema,
      scheduledMinutes: z.number().int().min(0).max(24 * 60 - 1),
    })
    .parse({
      stopId,
      scheduledMinutes: Math.min(
        24 * 60 - 1,
        Math.max(0, Math.round(scheduledMinutes)),
      ),
    });
  const result = await getPrisma().rallyStop.updateMany({
    where: { StopId: parsed.stopId },
    data: { ScheduledMinutes: parsed.scheduledMinutes },
  });
  if (result.count === 0) throw new Error("Stop not found");
}

export async function persistDeleteStop(stopId: number) {
  const parsed = stopIdSchema.parse(stopId);
  const result = await getPrisma().rallyStop.deleteMany({
    where: { StopId: parsed },
  });
  if (result.count === 0) throw new Error("Stop not found");
}

const createClockStopSchema = stopSchema.omit({ StopId: true }).extend({
  StopType: z.enum(["meal", "rest"]),
});

/** Insert one meal or rest stop on a leg. Same RallyStop columns as recalculate. */
export async function persistCreateStop(input: unknown): Promise<OpsStop> {
  const parsed = createClockStopSchema.parse(input);
  const row = await getPrisma().rallyStop.create({
    data: {
      Leg: parsed.Leg,
      StopType: parsed.StopType,
      Ordinal: parsed.Ordinal,
      DwellMinutes: parsed.DwellMinutes,
      Visited: parsed.Visited,
      ScheduledMinutes: parsed.ScheduledMinutes,
    },
  });
  return {
    StopId: row.StopId,
    Leg: row.Leg,
    StopType: row.StopType as OpsStop["StopType"],
    Ordinal: row.Ordinal,
    DwellMinutes: row.DwellMinutes,
    Visited: row.Visited,
    ScheduledMinutes: row.ScheduledMinutes,
  };
}

const stopOrdinalUpdateSchema = z.array(
  z.object({
    StopId: stopIdSchema,
    Ordinal: z.number().int(),
  }),
);

export async function persistStopOrdinals(
  updates: { StopId: number; Ordinal: number }[],
) {
  const parsed = stopOrdinalUpdateSchema.parse(updates);
  const prisma = getPrisma();
  await prisma.$transaction(
    parsed.map((update) =>
      prisma.rallyStop.updateMany({
        where: { StopId: update.StopId },
        data: { Ordinal: update.Ordinal },
      }),
    ),
  );
}

const replaceStopsSchema = z.object({
  leg: z.number().int(),
  stops: z.array(
    stopSchema.omit({ StopId: true }).extend({
      StopId: z.number().int().optional(),
      StopType: z.enum(STOP_TYPES),
    }),
  ),
  bonusOrdinals: ordinalUpdateSchema,
});

/**
 * Replace all ops stops on a leg with the planned set, and apply bonus ordinal
 * renumbering from recalculate. New stops (missing/negative StopId) are inserted.
 */
export async function persistReplaceStopsForLeg(input: unknown): Promise<OpsStop[]> {
  const parsed = replaceStopsSchema.parse(input);
  const prisma = getPrisma();

  const created = await prisma.$transaction(async (tx) => {
    await tx.rallyStop.deleteMany({ where: { Leg: parsed.leg } });

    if (parsed.bonusOrdinals.length > 0) {
      for (const update of parsed.bonusOrdinals) {
        await tx.rallyBonuses.updateMany({
          where: { BonusCode: update.BonusCode },
          data: { Ordinal: update.Ordinal },
        });
      }
    }

    const rows: OpsStop[] = [];
    for (const stop of parsed.stops) {
      const row = await tx.rallyStop.create({
        data: {
          Leg: parsed.leg,
          StopType: stop.StopType,
          Ordinal: stop.Ordinal,
          DwellMinutes: stop.DwellMinutes,
          Visited: stop.Visited,
          ScheduledMinutes: stop.ScheduledMinutes,
        },
      });
      rows.push({
        StopId: row.StopId,
        Leg: row.Leg,
        StopType: row.StopType as OpsStop["StopType"],
        Ordinal: row.Ordinal,
        DwellMinutes: row.DwellMinutes,
        Visited: row.Visited,
        ScheduledMinutes: row.ScheduledMinutes,
      });
    }
    return rows;
  });

  return created;
}
