import { describe, expect, it } from "vitest";
import {
  hoursLookClosed,
  parseAvailableHours,
  wallMinutesInZone,
} from "./available-hours";

const NY = "America/New_York";
const CHICAGO = "America/Chicago";

describe("parseAvailableHours", () => {
  it.each([
    "24 Hours",
    "24 hours",
    "24/7",
    "Anytime",
    "all day",
  ])("treats %s as always open", (hours) => {
    expect(parseAvailableHours(hours)).toEqual({ kind: "always" });
  });

  it.each([
    ["9-5", 9 * 60, 17 * 60],
    ["9:00-17:00", 9 * 60, 17 * 60],
    ["0900-1700", 9 * 60, 17 * 60],
    ["800-1700", 8 * 60, 17 * 60],
    ["9am-5pm", 9 * 60, 17 * 60],
    ["9:00 AM - 5:00 PM", 9 * 60, 17 * 60],
    ["10am to 1pm", 10 * 60, 13 * 60],
    ["11-1", 11 * 60, 13 * 60],
    ["2200-0600", 22 * 60, 6 * 60],
  ] as const)("parses %s", (hours, startMinutes, endMinutes) => {
    expect(parseAvailableHours(hours)).toEqual({
      kind: "window",
      startMinutes,
      endMinutes,
    });
  });

  it.each([
    null,
    "",
    "   ",
    "Daylight",
    "Daylight only",
    "0600-Dusk",
    "M-F 0900-1700",
    "see description",
    "call ahead",
    "9am-17:00",
    "0900-1700 and holidays",
  ])("returns null for unparsed hours %j", (hours) => {
    expect(parseAvailableHours(hours)).toBeNull();
  });
});

describe("hoursLookClosed", () => {
  it("flags a daytime window after local close", () => {
    // 6:30 PM ET
    const at = new Date("2026-12-30T23:30:00.000Z");
    expect(hoursLookClosed("0900-1700", at, NY)).toBe(true);
    expect(hoursLookClosed("9-5", at, NY)).toBe(true);
  });

  it("does not flag a daytime window during local open hours", () => {
    // 1:00 PM ET
    const at = new Date("2026-12-30T18:00:00.000Z");
    expect(hoursLookClosed("0900-1700", at, NY)).toBe(false);
  });

  it("uses the stop zone, not UTC, for the same instant", () => {
    // 21:30 UTC = 4:30 PM ET (open) and 3:30 PM CT (open).
    // 22:30 UTC = 5:30 PM ET (closed) and 4:30 PM CT (open).
    const at = new Date("2026-12-30T22:30:00.000Z");
    expect(hoursLookClosed("0900-1700", at, NY)).toBe(true);
    expect(hoursLookClosed("0900-1700", at, CHICAGO)).toBe(false);
  });

  it("does not flag always-open or unparsed hours", () => {
    const night = new Date("2026-12-30T05:00:00.000Z");
    expect(hoursLookClosed("24 Hours", night, NY)).toBe(false);
    expect(hoursLookClosed("Daylight", night, NY)).toBe(false);
    expect(hoursLookClosed(null, night, NY)).toBe(false);
  });

  it("treats overnight windows as open across midnight", () => {
    const late = new Date("2026-12-31T04:30:00.000Z"); // 11:30 PM ET
    const morning = new Date("2026-12-30T10:00:00.000Z"); // 5:00 AM ET
    const midday = new Date("2026-12-30T18:00:00.000Z"); // 1:00 PM ET
    expect(hoursLookClosed("2200-0600", late, NY)).toBe(false);
    expect(hoursLookClosed("2200-0600", morning, NY)).toBe(false);
    expect(hoursLookClosed("2200-0600", midday, NY)).toBe(true);
  });

  it("does not flag when the zone cannot be read", () => {
    const at = new Date("2026-12-30T23:30:00.000Z");
    expect(hoursLookClosed("0900-1700", at, "Not/AZone")).toBe(false);
  });
});

describe("wallMinutesInZone", () => {
  it("reads Eastern wall time", () => {
    expect(wallMinutesInZone(new Date("2026-12-30T18:00:00.000Z"), NY)).toBe(
      13 * 60,
    );
  });
});
