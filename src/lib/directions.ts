import type { Hop, HopRequest } from "./snapshot";

const METERS_PER_MILE = 1609.34;

export type RoutePathSummary = {
  distanceInMeters: number;
  /** Non-traffic duration; may be sourced from legacy `durationTrafficInSeconds` cache rows. */
  durationInSeconds: number;
};

/**
 * RallyDirectionsCache columns are Decimal(9,6). SQL Server rounds on insert
 * but compares a lookup parameter at its full precision, so any coordinate
 * with more than six decimals would be written under one key and looked up
 * under another (a permanent miss). Bonus coordinates are Decimal(9,4), so
 * rounding them is a no-op and existing rows keep their keys.
 */
export function roundCacheCoordinate(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function directionsCacheKey(request: HopRequest): {
  startLatitude: number;
  startLongitude: number;
  endLatitude: number;
  endLongitude: number;
} {
  return {
    startLatitude: roundCacheCoordinate(request.startLatitude),
    startLongitude: roundCacheCoordinate(request.startLongitude),
    endLatitude: roundCacheCoordinate(request.endLatitude),
    endLongitude: roundCacheCoordinate(request.endLongitude),
  };
}

/** String form of `directionsCacheKey` for in-memory maps. */
export function directionsCacheId(request: HopRequest): string {
  const key = directionsCacheKey(request);
  return `${key.startLatitude},${key.startLongitude}->${key.endLatitude},${key.endLongitude}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Prefer `durationInSeconds` (no-traffic / typical). Fall back to
 * `durationTrafficInSeconds` so existing RallyDirectionsCache rows still hit
 * without a bust, purge, key version, or schema migration (F19).
 */
function durationInSecondsFrom(properties: Record<string, unknown>): number | null {
  const durationInSeconds = properties.durationInSeconds;
  if (typeof durationInSeconds === "number") return durationInSeconds;
  const durationTrafficInSeconds = properties.durationTrafficInSeconds;
  if (typeof durationTrafficInSeconds === "number") {
    return durationTrafficInSeconds;
  }
  return null;
}

/** The 2025-01-01 payload. A Route Directions 1.0 body does not match. */
export function routePathSummary(value: unknown): RoutePathSummary | null {
  if (!isRecord(value) || !Array.isArray(value.features)) return null;
  for (const feature of value.features) {
    if (!isRecord(feature) || !isRecord(feature.properties)) continue;
    const properties = feature.properties;
    if (properties.type !== "RoutePath") continue;
    const distanceInMeters = properties.distanceInMeters;
    const durationInSeconds = durationInSecondsFrom(properties);
    if (typeof distanceInMeters !== "number" || durationInSeconds === null) {
      return null;
    }
    return { distanceInMeters, durationInSeconds };
  }
  return null;
}

export function isCurrentDirections(value: unknown): boolean {
  return routePathSummary(value) !== null;
}

export function trimDirections(value: unknown): string | null {
  const summary = routePathSummary(value);
  if (!summary) return null;
  return JSON.stringify({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          type: "RoutePath",
          distanceInMeters: summary.distanceInMeters,
          durationInSeconds: summary.durationInSeconds,
        },
      },
    ],
  });
}

export function hopFromDirections(
  request: HopRequest,
  value: unknown,
): Hop | null {
  const summary = routePathSummary(value);
  if (!summary) return null;
  const distanceMiles = summary.distanceInMeters / METERS_PER_MILE;
  const travelTimeMinutes = summary.durationInSeconds / 60;
  return {
    fromBonusCode: request.fromBonusCode,
    toBonusCode: request.toBonusCode,
    distanceMiles: Number(distanceMiles.toFixed(2)),
    travelTimeMinutes: Number(travelTimeMinutes.toFixed(2)),
  };
}

export function directionsRequestBody(request: HopRequest) {
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [request.startLongitude, request.startLatitude],
        },
        properties: { pointIndex: 0, pointType: "waypoint" as const },
      },
      {
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [request.endLongitude, request.endLatitude],
        },
        properties: { pointIndex: 1, pointType: "waypoint" as const },
      },
    ],
    optimizeRoute: "fastestWithoutTraffic" as const,
    routeOutputOptions: ["routePath" as const],
    maxRouteCount: 1,
    travelMode: "driving" as const,
  };
}
