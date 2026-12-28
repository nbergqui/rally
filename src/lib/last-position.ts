import type { Position } from "./snapshot";

export const LAST_POSITION_STORAGE_KEY = "rally.lastPosition";

type StoredPosition = Position & { updatedAt: string };

function isFiniteCoord(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function readLocalLastPosition(): Position | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_POSITION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPosition>;
    if (!isFiniteCoord(parsed.latitude) || !isFiniteCoord(parsed.longitude)) {
      return null;
    }
    if (parsed.latitude === 0 && parsed.longitude === 0) return null;
    return { latitude: parsed.latitude, longitude: parsed.longitude };
  } catch {
    return null;
  }
}

export function writeLocalLastPosition(
  position: Position,
  capturedAt: string = new Date().toISOString(),
): void {
  if (typeof window === "undefined") return;
  const payload: StoredPosition = {
    latitude: position.latitude,
    longitude: position.longitude,
    updatedAt: capturedAt,
  };
  try {
    window.localStorage.setItem(
      LAST_POSITION_STORAGE_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // Quota or private mode — DB persist can still succeed.
  }
}
