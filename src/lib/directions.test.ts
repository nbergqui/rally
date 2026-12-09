import { describe, expect, it } from "vitest";
import {
  directionsCacheKey,
  directionsRequestBody,
  hopFromDirections,
  isCurrentDirections,
  trimDirections,
} from "./directions";
import type { HopRequest } from "./snapshot";

const request: HopRequest = {
  fromBonusCode: "A",
  toBonusCode: "B",
  startLatitude: 41.6880984,
  startLongitude: -91.56557157,
  endLatitude: 42.123456789,
  endLongitude: -90.5,
};

const versionOne = {
  routes: [
    {
      summary: {
        travelTimeInSeconds: 120,
        lengthInMeters: 1609.34,
      },
    },
  ],
};

const current = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [-91.5, 41.6] },
      properties: { type: "Waypoint" },
    },
    {
      type: "Feature",
      properties: {
        type: "RoutePath",
        distanceInMeters: 1609.34,
        durationTrafficInSeconds: 120,
        legs: [{ distanceInMeters: 1609.34 }],
      },
    },
  ],
};

describe("directions cache shape", () => {
  it("treats a Route Directions 1.0 body as a miss", () => {
    expect(isCurrentDirections(versionOne)).toBe(false);
    expect(hopFromDirections(request, versionOne)).toBeNull();
  });

  it("reads drive time and distance from the 2025-01-01 route path", () => {
    expect(isCurrentDirections(current)).toBe(true);
    expect(hopFromDirections(request, current)).toEqual({
      fromBonusCode: "A",
      toBonusCode: "B",
      distanceMiles: 1,
      travelTimeMinutes: 2,
    });
  });

  it("stores the summary without the route geometry", () => {
    const trimmed = JSON.parse(trimDirections(current) ?? "{}");
    expect(trimmed.features[0].properties.legs).toBeUndefined();
    expect(trimmed.features[0].geometry).toBeUndefined();
    expect(isCurrentDirections(trimmed)).toBe(true);
  });

  it("rounds only the start of the cache key to six decimal places", () => {
    expect(directionsCacheKey(request)).toEqual({
      startLatitude: 41.688098,
      startLongitude: -91.565572,
      endLatitude: 42.123456789,
      endLongitude: -90.5,
    });
  });

  it("sends longitude then latitude for a driving route", () => {
    const body = directionsRequestBody(request);
    expect(body.travelMode).toBe("driving");
    expect(body.optimizeRoute).toBe("fastestWithTraffic");
    expect(body.features[0].geometry.coordinates).toEqual([
      request.startLongitude,
      request.startLatitude,
    ]);
    expect(body.features[1].geometry.coordinates).toEqual([
      request.endLongitude,
      request.endLatitude,
    ]);
  });
});
