import { describe, expect, it } from "vitest";
import {
  DEFAULT_RIDE_SETTINGS,
  normalizeRideSettings,
  rideSettingsFromRow,
  rideSettingsOf,
  rideSettingsToRow,
} from "./ride-settings";

describe("ride settings", () => {
  it("returns the shipped defaults when a snapshot has no settings", () => {
    expect(rideSettingsOf({})).toEqual(DEFAULT_RIDE_SETTINGS);
  });

  it("fills missing keys and clamps out-of-range values", () => {
    expect(
      normalizeRideSettings({
        gasMilesToEmpty: 0,
        gpsRefreshMinutes: 2000,
        mealScheduledMinutes: -5,
      }),
    ).toMatchObject({
      gasMilesToEmpty: 1,
      gpsRefreshMinutes: 1440,
      mealScheduledMinutes: 0,
      gasDwellMinutes: 10,
    });
  });

  it("round-trips a database row", () => {
    const row = rideSettingsToRow({
      ...DEFAULT_RIDE_SETTINGS,
      gasMilesToEmpty: 180,
      gpsRefreshMinutes: 0,
    });
    expect(rideSettingsFromRow(row)).toMatchObject({
      gasMilesToEmpty: 180,
      gpsRefreshMinutes: 0,
    });
  });
});
