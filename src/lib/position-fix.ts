import { z } from "zod";

export const MAX_QUEUED_POSITIONS = 2000;
export const POSITION_FLUSH_BATCH_SIZE = 50;

export const positionFixSchema = z.object({
  id: z.string().min(1).max(100),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  capturedAt: z.string().datetime(),
});

export type PositionFix = z.infer<typeof positionFixSchema>;

/** Match the Decimal(9,6) columns in RallyRiderPosition. */
export function roundPositionCoordinate(value: number): number {
  const rounded = Math.round(Math.abs(value) * 1_000_000) / 1_000_000;
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}
