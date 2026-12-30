import { describe, expect, it } from "vitest";
import {
  clockDraftFromMinutes,
  formatClockMinutes,
  integerDraftFromValue,
  numberModalViewportBox,
  parseClockDraft,
  parseIntegerDraft,
  sanitizeClockDraft,
  sanitizeIntegerDraft,
} from "./number-input";

describe("integer number drafts", () => {
  it("starts from the current value and can be cleared completely", () => {
    expect(integerDraftFromValue(250)).toBe("250");
    expect(sanitizeIntegerDraft("250")).toBe("250");
    expect(sanitizeIntegerDraft("25")).toBe("25");
    expect(sanitizeIntegerDraft("2")).toBe("2");
    expect(sanitizeIntegerDraft("")).toBe("");
    expect(parseIntegerDraft("", { min: 1 })).toBeNull();
  });

  it("accepts a confirmed integer inside the bounds", () => {
    expect(parseIntegerDraft("180", { min: 1 })).toBe(180);
    expect(parseIntegerDraft("0", { min: 0 })).toBe(0);
    expect(parseIntegerDraft("0", { min: 1 })).toBeNull();
    expect(parseIntegerDraft("12a", { min: 0, max: 60 })).toBe(12);
    expect(parseIntegerDraft("90", { min: 0, max: 60 })).toBeNull();
  });
});

describe("clock number drafts", () => {
  it("formats minutes past midnight as a 12-hour clock", () => {
    expect(formatClockMinutes(12 * 60)).toBe("12:00 PM");
    expect(formatClockMinutes(22 * 60 + 30)).toBe("10:30 PM");
    expect(formatClockMinutes(0)).toBe("12:00 AM");
    expect(clockDraftFromMinutes(9 * 60 + 5)).toEqual({
      time: "905",
      period: "AM",
    });
    expect(clockDraftFromMinutes(12 * 60)).toEqual({
      time: "1200",
      period: "PM",
    });
  });

  it("lets the last clock digit be cleared", () => {
    expect(sanitizeClockDraft("1200")).toBe("1200");
    expect(sanitizeClockDraft("120")).toBe("120");
    expect(sanitizeClockDraft("12")).toBe("12");
    expect(sanitizeClockDraft("1")).toBe("1");
    expect(sanitizeClockDraft("")).toBe("");
    expect(parseClockDraft("", "PM")).toBeNull();
  });

  it("parses keypad digits with AM or PM", () => {
    expect(parseClockDraft("12:00", "PM")).toBe(12 * 60);
    expect(parseClockDraft("1230", "PM")).toBe(12 * 60 + 30);
    expect(parseClockDraft("930", "AM")).toBe(9 * 60 + 30);
    expect(parseClockDraft("10:30", "PM")).toBe(22 * 60 + 30);
    expect(parseClockDraft("12:00", "AM")).toBe(0);
    expect(parseClockDraft("13:00", "PM")).toBeNull();
    expect(parseClockDraft("12:60", "PM")).toBeNull();
  });
});

describe("number modal viewport placement", () => {
  it("pins the modal to the top of the layout viewport", () => {
    expect(numberModalViewportBox(null, 844)).toEqual({
      top: 12,
      maxHeight: 820,
    });
  });

  it("follows the visual viewport when the iPhone keypad shrinks it", () => {
    expect(
      numberModalViewportBox({ offsetTop: 48, height: 420 }, 844),
    ).toEqual({
      top: 60,
      maxHeight: 396,
    });
  });
});
