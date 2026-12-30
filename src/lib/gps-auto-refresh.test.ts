import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GPS_REFRESH_STORAGE_KEY,
  readGpsRefreshInterval,
  rideClockIntervalMs,
  startGpsAutoRefresh,
  writeGpsRefreshInterval,
} from "./gps-auto-refresh";

let store: Map<string, string>;
let doc: EventTarget & { visibilityState: string };
let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-28T04:00:00Z"));
  store = new Map();
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
  doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", doc);
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("GPS refresh interval", () => {
  it("defaults to five minutes and restores a saved interval", () => {
    expect(readGpsRefreshInterval()).toBe(5);
    writeGpsRefreshInterval(10);
    expect(readGpsRefreshInterval()).toBe(10);
    writeGpsRefreshInterval(3);
    expect(readGpsRefreshInterval()).toBe(3);
    writeGpsRefreshInterval(0);
    expect(readGpsRefreshInterval()).toBe(0);
  });

  it("ticks the clock every second when GPS refresh is off", () => {
    expect(rideClockIntervalMs(0)).toBe(1000);
  });

  it("ticks the clock on the same interval as GPS refresh", () => {
    expect(rideClockIntervalMs(1)).toBe(60_000);
    expect(rideClockIntervalMs(5)).toBe(5 * 60_000);
    expect(rideClockIntervalMs(60)).toBe(60 * 60_000);
  });

  it("uses the default for invalid stored values", () => {
    for (const value of ["", "abc", "-1", "3.5", "1441"]) {
      store.set(GPS_REFRESH_STORAGE_KEY, value);
      expect(readGpsRefreshInterval()).toBe(5);
    }
  });
});

describe("GPS auto-refresh timer", () => {
  it("refreshes at each interval and stops after cleanup", async () => {
    const refresh = vi.fn();
    stop = startGpsAutoRefresh(5, refresh);
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("does not refresh when turned off", async () => {
    const refresh = vi.fn();
    stop = startGpsAutoRefresh(0, refresh);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("runs one overdue refresh when the page becomes visible", async () => {
    const refresh = vi.fn();
    stop = startGpsAutoRefresh(5, refresh);
    doc.visibilityState = "hidden";
    // Simulate a suspended device: time passes without timers firing.
    vi.setSystemTime(Date.now() + 30 * 60_000);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(1);

    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
