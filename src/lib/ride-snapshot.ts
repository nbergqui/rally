import { snapshotSchema, type Snapshot } from "./snapshot";

export const RIDE_SNAPSHOT_STORAGE_KEY = "rally.rideSnapshot";

type StoredRideSnapshot = {
  savedAt: string;
  snapshot: Snapshot;
};

function parseStored(raw: string): Snapshot | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StoredRideSnapshot>;
    const snapshot = snapshotSchema.safeParse(parsed.snapshot);
    return snapshot.success ? snapshot.data : null;
  } catch {
    return null;
  }
}

export function readRideSnapshot(): Snapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(RIDE_SNAPSHOT_STORAGE_KEY);
    if (raw == null || raw === "") return null;
    return parseStored(raw);
  } catch {
    return null;
  }
}

export function writeRideSnapshot(snapshot: Snapshot): void {
  if (typeof window === "undefined") return;
  const parsed = snapshotSchema.safeParse(snapshot);
  if (!parsed.success) return;
  const payload: StoredRideSnapshot = {
    savedAt: new Date().toISOString(),
    snapshot: parsed.data,
  };
  try {
    window.localStorage.setItem(
      RIDE_SNAPSHOT_STORAGE_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // Quota or private mode — the in-memory ride still runs.
  }
}

/** True when the saved snapshot can stand in for this ride (same active leg). */
export function savedSnapshotMatches(
  saved: Snapshot,
  current: Snapshot,
): boolean {
  return saved.activeLeg === current.activeLeg;
}
