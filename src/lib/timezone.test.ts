import { describe, expect, it } from "vitest";
import {
  formatEtaClock,
  ianaTimeZoneFromCoordinates,
  resolveEtaTimeZone,
  shortZoneLabel,
} from "./timezone";

describe("ianaTimeZoneFromCoordinates", () => {
  it("maps East Coast coordinates to America/New_York", () => {
    expect(ianaTimeZoneFromCoordinates(40.7128, -74.006)).toBe(
      "America/New_York",
    );
  });

  it("maps Iowa coordinates to America/Chicago", () => {
    expect(ianaTimeZoneFromCoordinates(41.6, -91.5)).toBe("America/Chicago");
  });

  it("maps Denver coordinates to America/Denver", () => {
    expect(ianaTimeZoneFromCoordinates(39.7392, -104.9903)).toBe(
      "America/Denver",
    );
  });

  it("maps Los Angeles coordinates to America/Los_Angeles", () => {
    expect(ianaTimeZoneFromCoordinates(34.0522, -118.2437)).toBe(
      "America/Los_Angeles",
    );
  });

  it("returns null for invalid coordinates", () => {
    expect(ianaTimeZoneFromCoordinates(Number.NaN, -91)).toBeNull();
    expect(ianaTimeZoneFromCoordinates(100, -91)).toBeNull();
    expect(ianaTimeZoneFromCoordinates(41, 200)).toBeNull();
  });
});

describe("resolveEtaTimeZone", () => {
  it("prefers the stop coordinates over the device zone", () => {
    expect(
      resolveEtaTimeZone({
        latitude: 41.6,
        longitude: -91.5,
        deviceTimeZone: "America/New_York",
      }),
    ).toBe("America/Chicago");
  });

  it("falls back to the device zone when coordinates are missing", () => {
    expect(
      resolveEtaTimeZone({
        latitude: null,
        longitude: null,
        deviceTimeZone: "America/Los_Angeles",
      }),
    ).toBe("America/Los_Angeles");
  });

  it("falls back when coordinates are the zero sentinel", () => {
    expect(
      resolveEtaTimeZone({
        latitude: 0,
        longitude: 0,
        deviceTimeZone: "America/Denver",
      }),
    ).toBe("America/Denver");
  });
});

describe("shortZoneLabel", () => {
  it("uses CT in both standard and daylight for Chicago", () => {
    const winter = new Date("2026-01-15T18:00:00.000Z");
    const summer = new Date("2026-07-15T18:00:00.000Z");
    expect(shortZoneLabel(winter, "America/Chicago")).toBe("CT");
    expect(shortZoneLabel(summer, "America/Chicago")).toBe("CT");
  });

  it("uses ET for New York across the DST boundary", () => {
    // US spring-forward 2026-03-08 02:00 local → 07:00 UTC
    const before = new Date("2026-03-08T06:30:00.000Z");
    const after = new Date("2026-03-08T07:30:00.000Z");
    expect(shortZoneLabel(before, "America/New_York")).toBe("ET");
    expect(shortZoneLabel(after, "America/New_York")).toBe("ET");
  });

  it("uses PT for Los Angeles", () => {
    expect(
      shortZoneLabel(new Date("2026-07-15T18:00:00.000Z"), "America/Los_Angeles"),
    ).toBe("PT");
  });
});

describe("formatEtaClock", () => {
  it("formats a Chicago stop ETA with a CT tag", () => {
    // 21:42 UTC on Dec 8 is 3:42 PM CT
    const arrival = new Date("2026-12-08T21:42:00.000Z");
    expect(
      formatEtaClock(arrival, {
        latitude: 41.6,
        longitude: -91.5,
        deviceTimeZone: "UTC",
      }),
    ).toBe("Dec 8, 3:42 PM CT");
  });

  it("formats a New York stop ETA with an ET tag", () => {
    // 20:42 UTC is 3:42 PM ET in December (EST)
    const arrival = new Date("2026-12-08T20:42:00.000Z");
    expect(
      formatEtaClock(arrival, {
        latitude: 40.7128,
        longitude: -74.006,
        deviceTimeZone: "UTC",
      }),
    ).toBe("Dec 8, 3:42 PM ET");
  });

  it("shifts the wall clock correctly across the spring DST change", () => {
    // Immediately after spring-forward: 07:30 UTC = 3:30 AM EDT
    const afterSpringForward = new Date("2026-03-08T07:30:00.000Z");
    expect(
      formatEtaClock(afterSpringForward, {
        latitude: 40.7128,
        longitude: -74.006,
        deviceTimeZone: "UTC",
      }),
    ).toBe("Mar 8, 3:30 AM ET");
  });

  it("uses the device zone when stop coordinates are absent", () => {
    const arrival = new Date("2026-12-08T21:42:00.000Z");
    expect(
      formatEtaClock(arrival, {
        deviceTimeZone: "America/Los_Angeles",
      }),
    ).toBe("Dec 8, 1:42 PM PT");
  });

  it("shows different zone tags for a leg that crosses zones", () => {
    const arrival = new Date("2026-07-15T20:00:00.000Z");
    const eastern = formatEtaClock(arrival, {
      latitude: 40.7128,
      longitude: -74.006,
      deviceTimeZone: "UTC",
    });
    const pacific = formatEtaClock(arrival, {
      latitude: 34.0522,
      longitude: -118.2437,
      deviceTimeZone: "UTC",
    });
    expect(eastern).toBe("Jul 15, 4:00 PM ET");
    expect(pacific).toBe("Jul 15, 1:00 PM PT");
  });
});
