export const LAST_LEG_STORAGE_KEY = "rally.lastLeg";

export function readLocalLastLeg(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_LEG_STORAGE_KEY);
    if (raw == null || raw === "") return null;
    const leg = Number(raw);
    return Number.isInteger(leg) ? leg : null;
  } catch {
    return null;
  }
}

export function writeLocalLastLeg(leg: number): void {
  if (typeof window === "undefined") return;
  if (!Number.isInteger(leg)) return;
  try {
    window.localStorage.setItem(LAST_LEG_STORAGE_KEY, String(leg));
  } catch {
    // Quota or private mode — remember is best-effort.
  }
}

/**
 * Prefer an explicit `?leg=` when it exists in the leg list; otherwise a
 * stored leg when valid. Null means the caller should keep the default active
 * leg (invalid query, empty/invalid storage).
 */
export function resolvePreferredLeg({
  queryLeg,
  storedLeg,
  availableLegs,
}: {
  queryLeg: number | null;
  storedLeg: number | null;
  availableLegs: readonly number[];
}): number | null {
  const has = (leg: number) => availableLegs.includes(leg);
  if (queryLeg != null) {
    return has(queryLeg) ? queryLeg : null;
  }
  if (storedLeg != null && has(storedLeg)) return storedLeg;
  return null;
}
