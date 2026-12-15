"use server";

import { z } from "zod";
import { getPrisma } from "./db";
import {
  latestRiderPositionOrderBy,
  positionFromRiderRow,
} from "./rider-position";
import { getHops } from "./routes";
import {
  hopRequestSchema,
  positionSchema,
  type Hop,
  type Position,
} from "./snapshot";

const bonusCodeSchema = z.string().min(1);

export async function fetchHops(input: unknown): Promise<Hop[]> {
  const requests = z.array(hopRequestSchema).parse(input);
  return getHops(requests);
}

export async function loadLastKnownPosition(): Promise<Position | null> {
  const row = await getPrisma().rallyRiderPosition.findFirst({
    orderBy: latestRiderPositionOrderBy,
  });
  if (!row) return null;
  return positionFromRiderRow(row);
}

export async function persistLastKnownPosition(
  input: unknown,
): Promise<Position> {
  const position = positionSchema.parse(input);
  await getPrisma().rallyRiderPosition.create({
    data: {
      Latitude: position.latitude,
      Longitude: position.longitude,
      UpdatedAt: new Date(),
    },
  });
  return position;
}

export async function persistInclude(bonusCode: string, include: boolean) {
  const parsed = z
    .object({ bonusCode: bonusCodeSchema, include: z.boolean() })
    .parse({ bonusCode, include });
  const result = await getPrisma().rallyBonuses.updateMany({
    where: { BonusCode: parsed.bonusCode },
    data: { Include: parsed.include },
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
