import { z } from "zod";

/** 0 turns automatic GPS refresh off. One day is the longest accepted interval. */
export const MAX_GPS_REFRESH_MINUTES = 24 * 60;

export const rideSettingsSchema = z.object({
  gasMilesToEmpty: z.number().int().min(1),
  gasDwellMinutes: z.number().int().min(0),
  mealScheduledMinutes: z.number().int().min(0).max(24 * 60 - 1),
  mealDwellMinutes: z.number().int().min(0),
  restScheduledMinutes: z.number().int().min(0).max(24 * 60 - 1),
  restDwellMinutes: z.number().int().min(0),
  bonusLayoverMinutes: z.number().int().min(0),
  gpsRefreshMinutes: z.number().int().min(0).max(MAX_GPS_REFRESH_MINUTES),
});

export type RideSettings = z.infer<typeof rideSettingsSchema>;

export const DEFAULT_GAS_MILES_TO_EMPTY = 250;
export const DEFAULT_GAS_DWELL_MINUTES = 10;
export const DEFAULT_MEAL_DWELL_MINUTES = 45;
export const DEFAULT_REST_DWELL_MINUTES = 360;
/** 12:00 pm local */
export const DEFAULT_MEAL_SCHEDULED_MINUTES = 12 * 60;
/** 10:30 pm local */
export const DEFAULT_REST_SCHEDULED_MINUTES = 22 * 60 + 30;
export const DEFAULT_BONUS_LAYOVER_MINUTES = 5;
export const DEFAULT_GPS_REFRESH_MINUTES = 5;

export const DEFAULT_RIDE_SETTINGS: RideSettings = {
  gasMilesToEmpty: DEFAULT_GAS_MILES_TO_EMPTY,
  gasDwellMinutes: DEFAULT_GAS_DWELL_MINUTES,
  mealScheduledMinutes: DEFAULT_MEAL_SCHEDULED_MINUTES,
  mealDwellMinutes: DEFAULT_MEAL_DWELL_MINUTES,
  restScheduledMinutes: DEFAULT_REST_SCHEDULED_MINUTES,
  restDwellMinutes: DEFAULT_REST_DWELL_MINUTES,
  bonusLayoverMinutes: DEFAULT_BONUS_LAYOVER_MINUTES,
  gpsRefreshMinutes: DEFAULT_GPS_REFRESH_MINUTES,
};

export const SETTINGS_ROW_ID = 1;

export function isGpsRefreshInterval(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_GPS_REFRESH_MINUTES
  );
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Fill missing keys from defaults and clamp to accepted ranges. */
export function normalizeRideSettings(
  input: Partial<RideSettings> | null | undefined,
): RideSettings {
  const source = { ...DEFAULT_RIDE_SETTINGS, ...(input ?? {}) };
  return rideSettingsSchema.parse({
    gasMilesToEmpty: clampInt(source.gasMilesToEmpty, 1, 10_000),
    gasDwellMinutes: clampInt(source.gasDwellMinutes, 0, 24 * 60),
    mealScheduledMinutes: clampInt(source.mealScheduledMinutes, 0, 24 * 60 - 1),
    mealDwellMinutes: clampInt(source.mealDwellMinutes, 0, 24 * 60),
    restScheduledMinutes: clampInt(source.restScheduledMinutes, 0, 24 * 60 - 1),
    restDwellMinutes: clampInt(source.restDwellMinutes, 0, 24 * 60),
    bonusLayoverMinutes: clampInt(source.bonusLayoverMinutes, 0, 24 * 60),
    gpsRefreshMinutes: clampInt(
      source.gpsRefreshMinutes,
      0,
      MAX_GPS_REFRESH_MINUTES,
    ),
  });
}

export function rideSettingsOf(snapshot: {
  settings?: Partial<RideSettings> | null;
}): RideSettings {
  return normalizeRideSettings(snapshot.settings);
}

export function rideSettingsFromRow(row: {
  GasMilesToEmpty: number;
  GasDwellMinutes: number;
  MealScheduledMinutes: number;
  MealDwellMinutes: number;
  RestScheduledMinutes: number;
  RestDwellMinutes: number;
  BonusLayoverMinutes: number;
  GpsRefreshMinutes: number;
}): RideSettings {
  return normalizeRideSettings({
    gasMilesToEmpty: row.GasMilesToEmpty,
    gasDwellMinutes: row.GasDwellMinutes,
    mealScheduledMinutes: row.MealScheduledMinutes,
    mealDwellMinutes: row.MealDwellMinutes,
    restScheduledMinutes: row.RestScheduledMinutes,
    restDwellMinutes: row.RestDwellMinutes,
    bonusLayoverMinutes: row.BonusLayoverMinutes,
    gpsRefreshMinutes: row.GpsRefreshMinutes,
  });
}

export function rideSettingsToRow(settings: RideSettings): {
  GasMilesToEmpty: number;
  GasDwellMinutes: number;
  MealScheduledMinutes: number;
  MealDwellMinutes: number;
  RestScheduledMinutes: number;
  RestDwellMinutes: number;
  BonusLayoverMinutes: number;
  GpsRefreshMinutes: number;
} {
  const normalized = normalizeRideSettings(settings);
  return {
    GasMilesToEmpty: normalized.gasMilesToEmpty,
    GasDwellMinutes: normalized.gasDwellMinutes,
    MealScheduledMinutes: normalized.mealScheduledMinutes,
    MealDwellMinutes: normalized.mealDwellMinutes,
    RestScheduledMinutes: normalized.restScheduledMinutes,
    RestDwellMinutes: normalized.restDwellMinutes,
    BonusLayoverMinutes: normalized.bonusLayoverMinutes,
    GpsRefreshMinutes: normalized.gpsRefreshMinutes,
  };
}
