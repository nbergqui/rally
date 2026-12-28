import { describe, expect, it } from "vitest";
import {
  directionsCacheId,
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

/** Fresh Azure 2025-01-01 response with both duration fields. */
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
        durationInSeconds: 120,
        durationTrafficInSeconds: 180,
        legs: [{ distanceInMeters: 1609.34 }],
      },
    },
  ],
};

/** Legacy trimmed cache row from traffic-era fetches (F19: leave as-is). */
const legacyTrafficCache = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {
        type: "RoutePath",
        distanceInMeters: 3218.68,
        durationTrafficInSeconds: 240,
      },
    },
  ],
};

describe("directions cache shape", () => {
  it("treats a Route Directions 1.0 body as a miss", () => {
    expect(isCurrentDirections(versionOne)).toBe(false);
    expect(hopFromDirections(request, versionOne)).toBeNull();
  });

  it("reads non-traffic durationInSeconds from the 2025-01-01 route path", () => {
    expect(isCurrentDirections(current)).toBe(true);
    expect(hopFromDirections(request, current)).toEqual({
      fromBonusCode: "A",
      toBonusCode: "B",
      distanceMiles: 1,
      travelTimeMinutes: 2,
    });
  });

  it("still hits legacy cache rows that only have durationTrafficInSeconds", () => {
    expect(isCurrentDirections(legacyTrafficCache)).toBe(true);
    expect(hopFromDirections(request, legacyTrafficCache)).toEqual({
      fromBonusCode: "A",
      toBonusCode: "B",
      distanceMiles: 2,
      travelTimeMinutes: 4,
    });
  });

  it("prefers durationInSeconds when both duration fields are present", () => {
    expect(hopFromDirections(request, current)?.travelTimeMinutes).toBe(2);
  });

  it("stores the summary with durationInSeconds and without the route geometry", () => {
    const trimmed = JSON.parse(trimDirections(current) ?? "{}");
    expect(trimmed.features[0].properties.legs).toBeUndefined();
    expect(trimmed.features[0].geometry).toBeUndefined();
    expect(trimmed.features[0].properties.durationInSeconds).toBe(120);
    expect(
      trimmed.features[0].properties.durationTrafficInSeconds,
    ).toBeUndefined();
    expect(isCurrentDirections(trimmed)).toBe(true);
  });

  it("trims a legacy traffic-only row into durationInSeconds without requiring a re-fetch", () => {
    const trimmed = JSON.parse(trimDirections(legacyTrafficCache) ?? "{}");
    expect(trimmed.features[0].properties.durationInSeconds).toBe(240);
    expect(hopFromDirections(request, trimmed)?.travelTimeMinutes).toBe(4);
  });

  it("rounds start and end of the cache key to the Decimal(9,6) column scale", () => {
    expect(directionsCacheKey(request)).toEqual({
      startLatitude: 41.688098,
      startLongitude: -91.565572,
      endLatitude: 42.123457,
      endLongitude: -90.5,
    });
  });

  it("leaves Decimal(9,4) bonus coordinates unchanged so existing rows keep their keys", () => {
    const bonusToBonus: HopRequest = {
      fromBonusCode: "A",
      toBonusCode: "B",
      startLatitude: 41.6881,
      startLongitude: -91.5656,
      endLatitude: 42.1235,
      endLongitude: -90.5001,
    };
    expect(directionsCacheKey(bonusToBonus)).toEqual({
      startLatitude: 41.6881,
      startLongitude: -91.5656,
      endLatitude: 42.1235,
      endLongitude: -90.5001,
    });
    expect(directionsCacheId(bonusToBonus)).toBe(
      "41.6881,-91.5656->42.1235,-90.5001",
    );
  });

  it("gives GPS fixes that round to the same six decimals the same cache id", () => {
    const gps = (latitude: number, longitude: number): HopRequest => ({
      ...request,
      fromBonusCode: "CURRENT_LOCATION",
      startLatitude: latitude,
      startLongitude: longitude,
    });
    expect(directionsCacheId(gps(41.68809812, -91.56557157))).toBe(
      directionsCacheId(gps(41.68809849, -91.56557201)),
    );
    expect(directionsCacheId(gps(41.688098, -91.565572))).not.toBe(
      directionsCacheId(gps(41.688099, -91.565572)),
    );
  });

  it("requests fastestWithoutTraffic driving routes (longitude then latitude)", () => {
    const body = directionsRequestBody(request);
    expect(body.travelMode).toBe("driving");
    expect(body.optimizeRoute).toBe("fastestWithoutTraffic");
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
