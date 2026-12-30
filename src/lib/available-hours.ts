/**
 * Conservative AvailableHours check. Hours are free text (VARCHAR 50).
 * Unparsed strings never count as closed, so the ride screen does not show a
 * false warning. All parsed times are local to the stop.
 */

export type ParsedHours =
  | { kind: "always" }
  | { kind: "window"; startMinutes: number; endMinutes: number };

const ALWAYS_OPEN = new Set([
  "24 hours",
  "24 hour",
  "24 hrs",
  "24hrs",
  "24hr",
  "24/7",
  "24-7",
  "24 7",
  "anytime",
  "all day",
  "open 24 hours",
  "open 24/7",
]);

const RANGE_SPLIT = /\s*(?:-|–|—|to)\s*/i;

function normalizeHours(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").replace(/\.+$/, "").toLowerCase();
}

function clampClock(hours: number, minutes: number): number | null {
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

type TimeToken = {
  hours: number;
  minutes: number;
  meridiem: "am" | "pm" | null;
  military: boolean;
};

function parseTimeToken(raw: string): TimeToken | null {
  const text = raw.trim().toLowerCase().replace(/\./g, "");
  if (!text) return null;

  const meridiemMatch = text.match(/^(.*?)(?:\s*)(am|pm)$/);
  const body = (meridiemMatch ? meridiemMatch[1] : text).trim();
  const meridiem = meridiemMatch ? (meridiemMatch[2] as "am" | "pm") : null;
  if (!body) return null;

  if (/^\d{3,4}$/.test(body)) {
    if (meridiem) return null;
    const padded = body.padStart(4, "0");
    const hours = Number(padded.slice(0, 2));
    const minutes = Number(padded.slice(2));
    if (clampClock(hours, minutes) == null) return null;
    return { hours, minutes, meridiem: null, military: true };
  }

  const clock = body.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!clock) return null;
  const hours = Number(clock[1]);
  const minutes = clock[2] == null ? 0 : Number(clock[2]);
  if (minutes > 59) return null;

  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    return { hours, minutes, meridiem, military: false };
  }

  if (hours > 23) return null;
  return {
    hours,
    minutes,
    meridiem: null,
    military: hours > 12 || clock[2] != null || hours === 0,
  };
}

function tokenMinutes(token: TimeToken): number | null {
  if (token.meridiem) {
    let hours = token.hours % 12;
    if (token.meridiem === "pm") hours += 12;
    return clampClock(hours, token.minutes);
  }
  return clampClock(token.hours, token.minutes);
}

function windowFromTokens(start: TimeToken, end: TimeToken): ParsedHours | null {
  const startHasMeridiem = start.meridiem != null;
  const endHasMeridiem = end.meridiem != null;
  if (startHasMeridiem !== endHasMeridiem) return null;

  let startMinutes = tokenMinutes(start);
  let endMinutes = tokenMinutes(end);
  if (startMinutes == null || endMinutes == null) return null;

  // "9-5" / "11-1": both sides look like 12-hour clocks and the end is earlier.
  // Treat the end as afternoon rather than an overnight window.
  if (
    !startHasMeridiem &&
    !start.military &&
    !end.military &&
    start.hours >= 1 &&
    start.hours <= 12 &&
    end.hours >= 1 &&
    end.hours <= 12 &&
    endMinutes <= startMinutes
  ) {
    const afternoonEnd = tokenMinutes({ ...end, meridiem: "pm" });
    if (afternoonEnd == null) return null;
    endMinutes = afternoonEnd;
    if (start.hours === 12) {
      startMinutes = tokenMinutes({ ...start, meridiem: "pm" }) ?? startMinutes;
    }
  }

  if (startMinutes === endMinutes) return null;
  return { kind: "window", startMinutes, endMinutes };
}

/** Parse AvailableHours. Returns null when the string cannot be read safely. */
export function parseAvailableHours(
  raw: string | null | undefined,
): ParsedHours | null {
  if (raw == null) return null;
  const text = normalizeHours(raw);
  if (!text) return null;
  if (ALWAYS_OPEN.has(text)) return { kind: "always" };

  const parts = text.split(RANGE_SPLIT);
  if (parts.length !== 2) return null;
  const start = parseTimeToken(parts[0] ?? "");
  const end = parseTimeToken(parts[1] ?? "");
  if (!start || !end) return null;
  return windowFromTokens(start, end);
}

/** Wall-clock minutes from local midnight in `timeZone`, or null if invalid. */
export function wallMinutesInZone(date: Date, timeZone: string): number | null {
  if (!Number.isFinite(date.getTime()) || !timeZone) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    const minute = Number(parts.find((part) => part.type === "minute")?.value);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    // Some engines report midnight as 24.
    const normalizedHour = hour === 24 ? 0 : hour;
    return clampClock(normalizedHour, minute);
  } catch {
    return null;
  }
}

function isOpenAt(parsed: ParsedHours, minutes: number): boolean {
  if (parsed.kind === "always") return true;
  const { startMinutes, endMinutes } = parsed;
  if (startMinutes < endMinutes) {
    return minutes >= startMinutes && minutes < endMinutes;
  }
  return minutes >= startMinutes || minutes < endMinutes;
}

/**
 * True only when hours parse and the instant falls outside the open window.
 * Unparsed, empty, or always-open hours return false.
 */
export function hoursLookClosed(
  hours: string | null | undefined,
  at: Date,
  timeZone: string,
): boolean {
  const parsed = parseAvailableHours(hours);
  if (!parsed) return false;
  const minutes = wallMinutesInZone(at, timeZone);
  if (minutes == null) return false;
  return !isOpenAt(parsed, minutes);
}
