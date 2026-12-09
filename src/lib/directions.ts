import type { Hop, HopRequest } from "./snapshot";

const METERS_PER_MILE = 1609.34;

export type RoutePathSummary = {
  distanceInMeters: number;
  durationTrafficInSeconds: number;
};

export function roundStartCoordinate(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function directionsCacheKey(request: HopRequest): {
  startLatitude: number;
  startLongitude: number;
  endLatitude: number;
  endLongitude: number;
} {
  return {
    startLatitude: roundStartCoordinate(request.startLatitude),
    startLongitude: roundStartCoordinate(request.startLongitude),
    endLatitude: request.endLatitude,
    endLongitude: request.endLongitude,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The 2025-01-01 payload. A Route Directions 1.0 body does not match. */
export function routePathSummary(value: unknown): RoutePathSummary | null {
  if (!isRecord(value) || !Array.isArray(value.features)) return null;
  for (const feature of value.features) {
    if (!isRecord(feature) || !isRecord(feature.properties)) continue;
    const properties = feature.properties;
    if (properties.type !== "RoutePath") continue;
    const distanceInMeters = properties.distanceInMeters;
    const durationTrafficInSeconds = properties.durationTrafficInSeconds;
    if (
      typeof distanceInMeters !== "number" ||
      typeof durationTrafficInSeconds !== "number"
    ) {
      return null;
    }
    return { distanceInMeters, durationTrafficInSeconds };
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
          durationTrafficInSeconds: summary.durationTrafficInSeconds,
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
  const travelTimeMinutes = summary.durationTrafficInSeconds / 60;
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
    optimizeRoute: "fastestWithTraffic" as const,
    routeOutputOptions: ["routePath" as const],
    maxRouteCount: 1,
    travelMode: "driving" as const,
  };
}
