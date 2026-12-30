export const GPS_REFRESH_STORAGE_KEY = "rally.gpsRefreshMinutes";
export const DEFAULT_GPS_REFRESH_MINUTES = 5;
/** 0 turns automatic refresh off. One day is the longest accepted interval. */
export const MAX_GPS_REFRESH_MINUTES = 24 * 60;

export function isGpsRefreshInterval(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_GPS_REFRESH_MINUTES
  );
}

/**
 * Clock and cushion update on the same interval as Auto-refresh GPS.
 * Off (0) keeps the previous every-second tick so the glance still moves
 * when the rider has turned automatic GPS refresh off.
 */
export function rideClockIntervalMs(gpsRefreshMinutes: number): number {
  return gpsRefreshMinutes <= 0 ? 1000 : gpsRefreshMinutes * 60_000;
}

export function readGpsRefreshInterval(): number {
  if (typeof window === "undefined") return DEFAULT_GPS_REFRESH_MINUTES;
  try {
    const raw = window.localStorage.getItem(GPS_REFRESH_STORAGE_KEY);
    if (raw == null || raw.trim() === "") return DEFAULT_GPS_REFRESH_MINUTES;
    const value = Number(raw);
    return isGpsRefreshInterval(value) ? value : DEFAULT_GPS_REFRESH_MINUTES;
  } catch {
    return DEFAULT_GPS_REFRESH_MINUTES;
  }
}

export function writeGpsRefreshInterval(minutes: number): void {
  if (typeof window === "undefined" || !isGpsRefreshInterval(minutes)) return;
  try {
    window.localStorage.setItem(GPS_REFRESH_STORAGE_KEY, String(minutes));
  } catch {
    // The selected interval still applies until the page is closed.
  }
}

/**
 * Run refresh on an interval. Background tabs may delay timers; returning to
 * the page runs at most one overdue refresh.
 */
export function startGpsAutoRefresh(
  minutes: number,
  refresh: () => void | Promise<void>,
): () => void {
  if (minutes <= 0) return () => {};
  const interval = minutes * 60_000;
  let lastRun = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function schedule() {
    clearTimeout(timer);
    if (stopped) return;
    const now = Date.now();
    if (now < lastRun) lastRun = now;
    timer = setTimeout(check, Math.max(0, lastRun + interval - now));
  }

  function check() {
    if (stopped) return;
    const now = Date.now();
    if (now < lastRun) {
      lastRun = now;
    } else if (now - lastRun >= interval) {
      lastRun = now;
      try {
        void Promise.resolve(refresh()).catch(() => {});
      } catch {
        // The next interval tries again.
      }
    }
    schedule();
  }

  function onVisibilityChange() {
    if (document.visibilityState === "visible") check();
  }

  schedule();
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pageshow", onVisibilityChange);

  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pageshow", onVisibilityChange);
  };
}
