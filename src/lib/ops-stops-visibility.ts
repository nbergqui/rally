export const OPS_STOPS_VISIBLE_STORAGE_KEY = "rally.opsStopsVisible";

/** Default: show gas/meal/rest in the Included list. */
export function readLocalOpsStopsVisible(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(OPS_STOPS_VISIBLE_STORAGE_KEY);
    if (raw == null || raw === "") return true;
    if (raw === "0" || raw === "false") return false;
    if (raw === "1" || raw === "true") return true;
    return true;
  } catch {
    return true;
  }
}

export function writeLocalOpsStopsVisible(visible: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      OPS_STOPS_VISIBLE_STORAGE_KEY,
      visible ? "1" : "0",
    );
  } catch {
    // Quota or private mode — preference is best-effort.
  }
}
