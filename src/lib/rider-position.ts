import type { Position } from "./snapshot";

/** Most-recent GPS row: UpdatedAt desc, then Id desc as a tie-breaker. */
export const latestRiderPositionOrderBy = [
  { UpdatedAt: "desc" as const },
  { Id: "desc" as const },
];

export function positionFromRiderRow(row: {
  Latitude: unknown;
  Longitude: unknown;
}): Position | null {
  const latitude = Number(row.Latitude);
  const longitude = Number(row.Longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude, longitude };
}
