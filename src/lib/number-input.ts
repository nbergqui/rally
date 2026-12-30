/** Draft text and parsing for the shared number-input modal (F31 / F34). */

export const MINUTES_PER_DAY = 24 * 60;

/** Gap from the visual viewport edge so the modal sits at the top of the window. */
export const NUMBER_MODAL_VIEWPORT_MARGIN_PX = 12;

export type VisualViewportBox = {
  offsetTop: number;
  height: number;
};

/**
 * Place the number modal at the top of the visible window. On iPhone the
 * on-screen keypad shrinks and can offset `visualViewport`, so layout-viewport
 * centering would leave Done and Cancel under the keys.
 */
export function numberModalViewportBox(
  viewport: VisualViewportBox | null,
  fallbackHeight: number,
  margin = NUMBER_MODAL_VIEWPORT_MARGIN_PX,
): { top: number; maxHeight: number } {
  const top = (viewport?.offsetTop ?? 0) + margin;
  const height = viewport?.height ?? fallbackHeight;
  return { top, maxHeight: Math.max(0, height - margin * 2) };
}

export function integerDraftFromValue(value: number): string {
  return Number.isFinite(value) ? String(Math.trunc(value)) : "";
}

/** Keep digits only so the touch keypad can empty the field. */
export function sanitizeIntegerDraft(raw: string): string {
  return raw.replace(/\D+/g, "");
}

export function parseIntegerDraft(
  draft: string,
  bounds: { min?: number; max?: number } = {},
): number | null {
  const digits = sanitizeIntegerDraft(draft);
  if (digits === "") return null;
  const value = Number(digits);
  if (!Number.isInteger(value)) return null;
  if (bounds.min != null && value < bounds.min) return null;
  if (bounds.max != null && value > bounds.max) return null;
  return value;
}

export type ClockPeriod = "AM" | "PM";

export type ClockDraft = {
  time: string;
  period: ClockPeriod;
};

export function clockPartsFromMinutes(totalMinutes: number): {
  hour12: number;
  minute: number;
  period: ClockPeriod;
} {
  const clamped = Math.min(
    MINUTES_PER_DAY - 1,
    Math.max(0, Math.round(totalMinutes)),
  );
  const hour24 = Math.floor(clamped / 60);
  return {
    hour12: hour24 % 12 === 0 ? 12 : hour24 % 12,
    minute: clamped % 60,
    period: hour24 >= 12 ? "PM" : "AM",
  };
}

export function formatClockMinutes(totalMinutes: number): string {
  const { hour12, minute, period } = clockPartsFromMinutes(totalMinutes);
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

export function clockDraftFromMinutes(totalMinutes: number): ClockDraft {
  const { hour12, minute, period } = clockPartsFromMinutes(totalMinutes);
  return {
    time: `${hour12}${String(minute).padStart(2, "0")}`,
    period,
  };
}

/** Keep up to four keypad digits so the last digit can be cleared. */
export function sanitizeClockDraft(raw: string): string {
  return raw.replace(/\D+/g, "").slice(0, 4);
}

export function parseClockDraft(
  time: string,
  period: ClockPeriod,
): number | null {
  const digits = time.replace(/\D+/g, "");
  if (digits === "") return null;
  let hour12: number;
  let minute: number;
  if (digits.length <= 2) {
    hour12 = Number(digits);
    minute = 0;
  } else if (digits.length === 3) {
    hour12 = Number(digits.slice(0, 1));
    minute = Number(digits.slice(1));
  } else {
    hour12 = Number(digits.slice(0, 2));
    minute = Number(digits.slice(2));
  }
  if (!Number.isInteger(hour12) || hour12 < 1 || hour12 > 12) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  const hour24 =
    period === "AM" ? (hour12 === 12 ? 0 : hour12) : hour12 === 12 ? 12 : hour12 + 12;
  return hour24 * 60 + minute;
}
