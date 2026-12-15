import tzLookup from "@photostructure/tz-lookup";

/** Collapse US DST/standard short names into glanceable ET/CT/MT/PT. */
const GENERIC_US_ZONE: Record<string, string> = {
  EST: "ET",
  EDT: "ET",
  CST: "CT",
  CDT: "CT",
  MST: "MT",
  MDT: "MT",
  PST: "PT",
  PDT: "PT",
};

export type EtaZoneOptions = {
  latitude?: number | null;
  longitude?: number | null;
  /** Injected in tests; defaults to the runtime device zone. */
  deviceTimeZone?: string | null;
};

/**
 * Offline lat/lon → IANA zone. Returns null for missing/invalid coordinates.
 */
export function ianaTimeZoneFromCoordinates(
  latitude: number,
  longitude: number,
): string | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return null;
  }
  try {
    return tzLookup(latitude, longitude);
  } catch {
    return null;
  }
}

function deviceZoneFallback(deviceTimeZone?: string | null): string {
  if (deviceTimeZone && deviceTimeZone.length > 0) return deviceTimeZone;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Prefer the stop’s zone from coordinates; otherwise the device zone. */
export function resolveEtaTimeZone(options: EtaZoneOptions = {}): string {
  const { latitude, longitude, deviceTimeZone } = options;
  if (
    latitude != null &&
    longitude != null &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    !(latitude === 0 && longitude === 0)
  ) {
    const fromCoords = ianaTimeZoneFromCoordinates(latitude, longitude);
    if (fromCoords) return fromCoords;
  }
  return deviceZoneFallback(deviceTimeZone);
}

/**
 * Short zone label for the wall time at `date` in `timeZone`.
 * Uses CT-style labels for US zones so DST flips do not change the glance tag.
 */
export function shortZoneLabel(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "short",
  }).formatToParts(date);
  const name = parts.find((part) => part.type === "timeZoneName")?.value;
  if (!name) return timeZone;
  return GENERIC_US_ZONE[name] ?? name;
}

/**
 * Format an ETA for the ride screen: wall clock in the stop’s zone plus a short
 * zone tag (e.g. "Dec 8, 3:42 PM CT"). Instant math is unchanged; only display.
 */
export function formatEtaClock(
  date: Date,
  options: EtaZoneOptions = {},
): string {
  const timeZone = resolveEtaTimeZone(options);
  const clock = date.toLocaleString("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${clock} ${shortZoneLabel(date, timeZone)}`;
}
