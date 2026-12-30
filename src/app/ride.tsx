"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  clearDirectionsCache,
  fetchGpsRefreshHops,
  fetchHops,
  persistCreateStop,
  persistDeleteStop,
  persistInclude,
  persistLayover,
  persistLayoverForLeg,
  persistPositionFixes,
  persistOrdinals,
  persistReplaceStopsForLeg,
  persistSettings,
  persistStopDwell,
  persistStopScheduled,
  persistStopOrdinals,
  persistStopVisited,
  persistVisited,
} from "../lib/actions";
import { clearCacheAndReloadHops, type CacheClearResult } from "../lib/cache-clear";
import {
  eta,
  etaForRouteItem,
  estimateGasEta,
  formatHopTime,
  glance,
  gpsMissingReasonFromCode,
  stopRoute,
  type Glance,
  type GpsMissingReason,
} from "../lib/cushion";
import {
  DEFAULT_GPS_REFRESH_MINUTES,
  MAX_GPS_REFRESH_MINUTES,
  readGpsRefreshInterval,
  rideClockIntervalMs,
  startGpsAutoRefresh,
  writeGpsRefreshInterval,
} from "../lib/gps-auto-refresh";
import {
  normalizeRideSettings,
  rideSettingsOf,
  type RideSettings,
} from "../lib/ride-settings";
import { HopMemory } from "../lib/hop-memory";
import {
  gpsRefreshMissingHops,
  missingHopLabel,
  missingHopRequests,
  NO_MISSING_HOPS,
  visibleMissingHops,
  type SettledMissingHops,
} from "../lib/hop-warning";
import {
  enqueuePosition,
  flushPositionQueue,
  notifyPositionQueue,
  pendingPositionCount,
  readPositionQueue,
  POSITION_QUEUE_STORAGE_KEY,
  subscribePositionQueue,
} from "../lib/position-queue";
import {
  readLocalLastLeg,
  resolvePreferredLeg,
  writeLocalLastLeg,
} from "../lib/last-leg";
import {
  readLocalLastPosition,
  writeLocalLastPosition,
} from "../lib/last-position";
import {
  readLocalOpsStopsVisible,
  writeLocalOpsStopsVisible,
} from "../lib/ops-stops-visibility";
import {
  readRideSnapshot,
  savedSnapshotMatches,
  writeRideSnapshot,
} from "../lib/ride-snapshot";
import {
  addClockStop,
  availableOnLeg,
  canMoveDown,
  canMoveUp,
  includedOnLeg,
  mapsSearchUrl,
  moveBonus,
  orderedLegs,
  plannedHopRequests,
  remainingBonusHopRequests,
  nextTempStopId,
  remainingHopRequests,
  removeStop,
  replaceCreatedStop,
  replaceStopsForActiveLeg,
  applyBonusLayoverDefault,
  setActiveLeg,
  setInclude,
  setLayover,
  setPlannedHops,
  setPosition,
  setRemainingHops,
  setRideSettings,
  setStopDwell,
  setStopScheduled,
  setStopVisited,
  setVisited,
  wazeUrl,
  type Bonus,
  type HopRequest,
  type OpsStop,
  type Position,
  type Snapshot,
} from "../lib/snapshot";
import {
  canMoveRouteItem,
  coordsForRouteItem,
  moveRouteItem,
  opsStopTitle,
  recalculateOpsStops,
  routeItemsOnLeg,
  stopTypeLabel,
  usesOpsDisplayEta,
  visitControlFor,
  type RouteItem,
} from "../lib/stops";
import { hoursLookClosed } from "../lib/available-hours";
import { formatEtaClock, resolveEtaTimeZone } from "../lib/timezone";
import { CacheClearControl } from "./cache-clear-control";
import { ClockField, NumberField } from "./number-input-modal";
import { VisitChecklistModal } from "./visit-checklist-modal";

function gpsIntervalLabel(minutes: number): string {
  if (minutes <= 0) return "Off";
  return `Every ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

function scheduledMinutesFor(stop: OpsStop, snapshot: Snapshot): number {
  if (stop.ScheduledMinutes != null) return stop.ScheduledMinutes;
  const settings = rideSettingsOf(snapshot);
  return stop.StopType === "rest"
    ? settings.restScheduledMinutes
    : settings.mealScheduledMinutes;
}

function initialGpsInterval(snapshot: Snapshot): number {
  if (snapshot.settings) return rideSettingsOf(snapshot).gpsRefreshMinutes;
  return readGpsRefreshInterval();
}

function writeLegParam(leg: number) {
  const url = new URL(window.location.href);
  url.searchParams.set("leg", String(leg));
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function readQueryLeg(): number | null {
  const raw = new URL(window.location.href).searchParams.get("leg");
  if (raw == null || raw === "") return null;
  const leg = Number(raw);
  return Number.isInteger(leg) ? leg : null;
}

const DRIVE_TIMES_ERROR = "Drive times did not load";

type Fix =
  | { ok: true; position: Position }
  | { ok: false; reason: GpsMissingReason };

function samplePosition(): Promise<Fix> {
  return new Promise<Fix>((resolve) => {
    if (!navigator.geolocation) {
      resolve({ ok: false, reason: gpsMissingReasonFromCode(null) });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          ok: true,
          position: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
        }),
      (error) =>
        resolve({ ok: false, reason: gpsMissingReasonFromCode(error.code) }),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
}

function isBrowserOnline(): boolean {
  return navigator.onLine !== false;
}

function syncPositions(reconnect = false): Promise<boolean> {
  return flushPositionQueue(persistPositionFixes, { reconnect });
}

function rememberFix(position: Position) {
  const queued = enqueuePosition(position);
  writeLocalLastPosition(position, queued?.capturedAt);
  void syncPositions();
}

function firstUpcomingKey(snapshot: Snapshot): string | null {
  const first = routeItemsOnLeg(snapshot).find(
    (item) => item.kind === "bonus" && !item.bonus.Visited,
  );
  return first?.key ?? null;
}

export function Ride({
  initial,
  lastKnownPosition = null,
  openedFromSaved = false,
}: {
  initial: Snapshot;
  lastKnownPosition?: Position | null;
  openedFromSaved?: boolean;
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [now, setNow] = useState(() => new Date());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [figuresReady, setFiguresReady] = useState(
    () => initial.hops.length > 0 || initial.remainingHops.length > 0,
  );
  const [liveGps, setLiveGps] = useState(false);
  const [gpsMissingReason, setGpsMissingReason] =
    useState<GpsMissingReason>("unknown");
  const [openAvailable, setOpenAvailable] = useState<string | null>(null);
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>(
    () => {
      const first = firstUpcomingKey(initial);
      return first ? { [first]: true } : {};
    },
  );

  function setItemExpanded(key: string, open: boolean) {
    setExpandedItems((current) =>
      Boolean(current[key]) === open ? current : { ...current, [key]: open },
    );
  }
  const [checks, setChecks] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [checklistKey, setChecklistKey] = useState<string | null>(null);
  const [milesToEmpty, setMilesToEmpty] = useState(
    () => rideSettingsOf(initial).gasMilesToEmpty,
  );
  const [showOpsStops, setShowOpsStops] = useState(true);
  const revision = useRef(0);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [hopMemory] = useState(() => new HopMemory());
  const [missingHops, setMissingHops] =
    useState<SettledMissingHops>(NO_MISSING_HOPS);
  /** Revision whose planned/edit hops have finished loading. */
  const settledRevision = useRef(0);
  /** Planned chain last published to `snapshot.hops`. */
  const settledPlanned = useRef<HopRequest[] | null>(null);
  const gpsRefreshInFlight = useRef<Promise<void> | null>(null);
  const initialLoading = useRef(true);
  const initialLoad = useRef<Promise<void> | null>(null);
  const needsDriveTimeRecovery = useRef(false);
  const [gpsInterval, setGpsInterval] = useState<number | null>(() =>
    initialGpsInterval(initial),
  );
  const [offlineNotice, setOfflineNotice] = useState(openedFromSaved);
  const pendingPositions = useSyncExternalStore(
    subscribePositionQueue,
    pendingPositionCount,
    () => 0,
  );

  useEffect(() => {
    setShowOpsStops(readLocalOpsStopsVisible());
  }, []);

  function publish(next: Snapshot) {
    snapshotRef.current = next;
    setSnapshot(next);
  }

  function rememberRide(next: Snapshot = snapshotRef.current) {
    writeRideSnapshot(next);
  }

  function applySavedHops(current: Snapshot, seedMemory: boolean): Snapshot {
    const saved = readRideSnapshot();
    if (!saved || !savedSnapshotMatches(saved, current)) return current;
    const positioned =
      !current.position && saved.position
        ? setPosition(current, saved.position)
        : current;
    if (seedMemory) {
      const planned = plannedHopRequests(positioned);
      const remaining = remainingHopRequests(positioned);
      hopMemory.seed(planned, saved.hops);
      hopMemory.seed(remaining, saved.remainingHops);
      hopMemory.seed(
        remainingBonusHopRequests(positioned),
        saved.remainingHops,
      );
      return setRemainingHops(
        setPlannedHops(positioned, hopMemory.hopsFor(planned)),
        hopMemory.hopsFor(remaining),
      );
    }
    return setRemainingHops(
      setPlannedHops(
        positioned,
        saved.hops.length > 0 ? saved.hops : positioned.hops,
      ),
      saved.remainingHops.length > 0
        ? saved.remainingHops
        : positioned.remainingHops,
    );
  }

  useEffect(() => {
    const ms =
      gpsInterval == null ? 1000 : rideClockIntervalMs(gpsInterval);
    const id = setInterval(() => setNow(new Date()), ms);
    const onVisible = () => {
      if (document.visibilityState === "visible") setNow(new Date());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [gpsInterval]);

  useEffect(() => {
    const syncOffline = () => setOfflineNotice(!isBrowserOnline() || openedFromSaved);
    syncOffline();
    window.addEventListener("online", syncOffline);
    window.addEventListener("offline", syncOffline);
    return () => {
      window.removeEventListener("online", syncOffline);
      window.removeEventListener("offline", syncOffline);
    };
  }, [openedFromSaved]);

  const openedOffline = useRef(false);
  useEffect(() => {
    if (navigator.onLine === false) openedOffline.current = true;
    const onOnline = () => {
      if (openedFromSaved || openedOffline.current) window.location.reload();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [openedFromSaved]);

  // Restore remembered leg before the hops effect so the first hop fetch
  // uses the resolved leg. Explicit ?leg= wins; empty/invalid storage keeps
  // the server default. Does not change the deliberate Change-leg UI.
  useEffect(() => {
    const queryLeg = readQueryLeg();
    const availableLegs = snapshotRef.current.legs.map((leg) => leg.Leg);
    const preferred = resolvePreferredLeg({
      queryLeg,
      storedLeg: readLocalLastLeg(),
      availableLegs,
    });
    if (preferred == null) return;

    writeLocalLastLeg(preferred);
    if (preferred === snapshotRef.current.activeLeg) {
      if (queryLeg == null) writeLegParam(preferred);
      return;
    }
    if (queryLeg != null) return;

    publish(setActiveLeg(snapshotRef.current, preferred));
    writeLegParam(preferred);
  }, []);

  const restoredInitialExpansion = useRef(false);
  useEffect(() => {
    if (restoredInitialExpansion.current) return;
    restoredInitialExpansion.current = true;
    const current = snapshotRef.current;
    const first = firstUpcomingKey(current);
    setExpandedItems(first ? { [first]: true } : {});
  }, []);

  /** Remaining chain via the GPS-refresh path: at most one Azure call (GPS -> next). */
  async function loadGpsRemaining(positioned: Snapshot) {
    const requests = remainingHopRequests(positioned);
    await hopMemory.loadGpsRefresh(requests, fetchGpsRefreshHops);
    return hopMemory.hopsFor(requests);
  }

  function settlePlanned(requests: HopRequest[]) {
    settledPlanned.current = requests;
    const planned = missingHopRequests(requests, hopMemory);
    setMissingHops((current) => ({ ...current, planned }));
  }

  function settleRemaining(requests: HopRequest[]) {
    const remaining = missingHopRequests(requests, hopMemory);
    setMissingHops((current) => ({ ...current, remaining }));
  }

  /** Fill planned hops that a remaining-only load recovered, from memory only. */
  function withRecoveredPlanned(current: Snapshot): Snapshot {
    const settled = settledPlanned.current;
    if (!settled) return current;
    const requests = plannedHopRequests(current);
    const unchanged =
      requests.length === settled.length &&
      requests.every(
        (request, index) =>
          request.fromBonusCode === settled[index].fromBonusCode &&
          request.toBonusCode === settled[index].toBonusCode,
      );
    if (!unchanged) return current;
    return setPlannedHops(current, hopMemory.hopsFor(requests));
  }

  // Page load (and a browser reload) is the GPS refresh path plus a one-time
  // load of the bonus -> bonus hops, which starts while GPS is still sampling.
  useEffect(() => {
    let cancelled = false;
    initialLoading.current = true;
    const revAtStart = revision.current;
    const restoredAtStart = applySavedHops(snapshotRef.current, false);
    if (
      restoredAtStart.hops.length > 0 ||
      restoredAtStart.remainingHops.length > 0 ||
      restoredAtStart.position
    ) {
      publish(restoredAtStart);
      if (
        restoredAtStart.hops.length > 0 ||
        restoredAtStart.remainingHops.length > 0
      ) {
        setFiguresReady(true);
      }
    }
    const start = snapshotRef.current;
    const bonusHops = hopMemory.load(
      [...plannedHopRequests(start), ...remainingBonusHopRequests(start)],
      fetchHops,
    );
    // Awaited below; this only keeps an unmount during GPS sampling quiet.
    bonusHops.catch(() => {});

    initialLoad.current = (async () => {
      try {

        const fix = await samplePosition();
        if (cancelled) return;

        let here: Position | null;
        if (fix.ok) {
          here = fix.position;
          rememberFix(here);
        } else {
          setGpsMissingReason(fix.reason);
          here = readLocalLastPosition() ?? lastKnownPosition;
        }
        setLiveGps(fix.ok);
        publish(setPosition(snapshotRef.current, here));

        await bonusHops;
        if (cancelled) return;
        const rev = revision.current;
        const current = snapshotRef.current;
        const remaining = await loadGpsRemaining(current);
        if (cancelled || revision.current !== rev) return;
        let updated = setRemainingHops(snapshotRef.current, remaining);
        const remainingRequests = remainingHopRequests(current);
        if (rev === revAtStart) {
          const plannedRequests = plannedHopRequests(current);
          updated = setPlannedHops(updated, hopMemory.hopsFor(plannedRequests));
          settlePlanned(plannedRequests);
          settleRemaining(remainingRequests);
          settledRevision.current = rev;
        } else {
          const editPending = settledRevision.current !== rev;
          setMissingHops((previous) => ({
            ...previous,
            remaining: gpsRefreshMissingHops(
              remainingRequests,
              hopMemory,
              [...previous.remaining, ...previous.planned],
              editPending,
            ),
          }));
        }
        publish(updated);
        setFiguresReady(true);
        rememberRide(updated);
        setSaveError((error) => (error === DRIVE_TIMES_ERROR ? null : error));
      } catch {
        if (!cancelled) {
          const restored = applySavedHops(snapshotRef.current, true);
          if (restored.hops.length > 0 || restored.remainingHops.length > 0) {
            publish(restored);
            setFiguresReady(true);
            needsDriveTimeRecovery.current = true;
            setSaveError(null);
          } else {
            needsDriveTimeRecovery.current = true;
            setSaveError(DRIVE_TIMES_ERROR);
          }
        }
      } finally {
        if (!cancelled) initialLoading.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initial, lastKnownPosition]);

  /**
   * Re-sample GPS and refresh the remaining chain. Requests only the
   * current-location -> next-unvisited hop from the server; bonus -> bonus
   * hops are reused from memory (or read cache-only), so each call costs at
   * most one Azure Maps call. Overlapping calls share one run (for F29's timer).
   */
  function refreshGps(): Promise<void> {
    if (gpsRefreshInFlight.current) return gpsRefreshInFlight.current;
    const run = (async () => {
      const fix = await samplePosition();
      if (!fix.ok) {
        setGpsMissingReason(fix.reason);
        setLiveGps(false);
        return;
      }
      rememberFix(fix.position);
      setLiveGps(true);
      const positioned = setPosition(snapshotRef.current, fix.position);
      publish(positioned);
      const rev = revision.current;
      if (navigator.onLine === false) {
        // Keep the last displayed drive times until the network returns.
        needsDriveTimeRecovery.current = true;
        const requests = remainingHopRequests(positioned);
        if (requests.every((request) => hopMemory.has(request))) {
          settleRemaining(requests);
          publish(
            withRecoveredPlanned(
              setRemainingHops(snapshotRef.current, hopMemory.hopsFor(requests)),
            ),
          );
          setFiguresReady(true);
        }
        return;
      }
      const remaining = await loadGpsRemaining(positioned);
      needsDriveTimeRecovery.current = false;
      if (revision.current !== rev) return;
      const editPending =
        initialLoading.current || settledRevision.current !== rev;
      const requests = remainingHopRequests(positioned);
      setMissingHops((current) => ({
        ...current,
        remaining: gpsRefreshMissingHops(
          requests,
          hopMemory,
          [...current.remaining, ...current.planned],
          editPending,
        ),
      }));
      publish(
        withRecoveredPlanned(setRemainingHops(snapshotRef.current, remaining)),
      );
      setFiguresReady(true);
      rememberRide();
      setSaveError((error) => (error === DRIVE_TIMES_ERROR ? null : error));
    })()
      .catch(() => {
        needsDriveTimeRecovery.current = true;
        setSaveError(DRIVE_TIMES_ERROR);
      })
      .finally(() => {
        gpsRefreshInFlight.current = null;
      });
    gpsRefreshInFlight.current = run;
    return run;
  }

  const refreshGpsRef = useRef(refreshGps);
  refreshGpsRef.current = refreshGps;

  useEffect(() => {
    const minutes = initialGpsInterval(snapshotRef.current);
    setGpsInterval(minutes);
    writeGpsRefreshInterval(minutes);
  }, []);

  useEffect(() => {
    if (gpsInterval == null) return;
    return startGpsAutoRefresh(gpsInterval, async () => {
      void syncPositions();
      if (initialLoading.current) return;
      await refreshGpsRef.current();
    });
  }, [gpsInterval]);

  useEffect(() => {
    let cancelled = false;
    let recovering = false;

    async function recoverDriveTimes() {
      if (cancelled || recovering || navigator.onLine === false) return;
      recovering = true;
      try {
        if (initialLoading.current && initialLoad.current) {
          await initialLoad.current;
        }
        if (gpsRefreshInFlight.current) await gpsRefreshInFlight.current;
        if (
          !cancelled &&
          !initialLoading.current &&
          needsDriveTimeRecovery.current &&
          isBrowserOnline()
        ) {
          await refreshGpsRef.current();
        }
      } finally {
        recovering = false;
      }
    }

    const onOnline = () => {
      notifyPositionQueue();
      void syncPositions(true);
      void recoverDriveTimes();
    };
    const onOffline = () => notifyPositionQueue();
    const onStorage = (event: StorageEvent) => {
      if (event.key === POSITION_QUEUE_STORAGE_KEY || event.key === null) {
        notifyPositionQueue();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncPositions();
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    void syncPositions();

    // Some networks regain connectivity without firing an online event.
    const retry = setInterval(() => {
      if (navigator.onLine === false) return;
      if (readPositionQueue().length > 0) void syncPositions();
    }, 30_000);

    return () => {
      cancelled = true;
      clearInterval(retry);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // No manual refresh control exists (F2 skipped); expose the automatic
  // refresh path for local checks from the browser console.
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const target = window as Window & { rallyRefreshGps?: () => Promise<void> };
    target.rallyRefreshGps = () => refreshGpsRef.current();
    return () => {
      delete target.rallyRefreshGps;
    };
  }, []);

  async function refreshHops(next: Snapshot, rev: number, mode: "all" | "remaining") {
    const plannedRequests = mode === "all" ? plannedHopRequests(next) : null;
    const remainingRequests = next.position ? remainingHopRequests(next) : [];
    await hopMemory.load(
      [...(plannedRequests ?? []), ...remainingRequests],
      fetchHops,
    );
    if (revision.current !== rev) return;
    let updated = snapshotRef.current;
    if (plannedRequests) {
      updated = setPlannedHops(updated, hopMemory.hopsFor(plannedRequests));
      settlePlanned(plannedRequests);
    } else {
      updated = withRecoveredPlanned(updated);
    }
    updated = setRemainingHops(updated, hopMemory.hopsFor(remainingRequests));
    settleRemaining(remainingRequests);
    settledRevision.current = rev;
    publish(updated);
    setFiguresReady(true);
    rememberRide(updated);
  }

  async function onInclude(bonus: Bonus, include: boolean) {
    const rev = ++revision.current;
    let next = setInclude(
      snapshotRef.current,
      bonus.BonusCode,
      include,
      new Date(),
    );
    const layover = rideSettingsOf(next).bonusLayoverMinutes;
    if (include) {
      next = setLayover(next, bonus.BonusCode, layover);
    }
    setItemExpanded(`bonus:${bonus.BonusCode}`, false);
    publish(next);
    try {
      const saved = next.bonuses.find((item) => item.BonusCode === bonus.BonusCode);
      await persistInclude(
        bonus.BonusCode,
        include,
        include ? saved?.Ordinal : undefined,
      );
      if (include) {
        await persistLayover(bonus.BonusCode, layover);
      }
    } catch {
      setSaveError("Not saved");
      return;
    }
    try {
      await refreshHops(next, rev, "all");
      setSaveError(null);
    } catch {
      setSaveError("Drive times did not load");
    }
  }

  async function onVisited(bonus: Bonus, visited: boolean) {
    const previous = snapshotRef.current;
    const next = setVisited(previous, bonus.BonusCode, visited);
    if (next === previous) return;
    setItemExpanded(`bonus:${bonus.BonusCode}`, false);
    const rev = ++revision.current;
    publish(next);
    try {
      await persistVisited(bonus.BonusCode, visited);
    } catch {
      setSaveError("Not saved");
      return;
    }
    try {
      await refreshHops(next, rev, "remaining");
      setSaveError(null);
    } catch {
      setSaveError("Drive times did not load");
    }
  }

  async function onMove(item: RouteItem, direction: "up" | "down") {
    const previous = snapshotRef.current;
    // When ops stops are hidden, move bonuses against neighboring bonuses only
    // so Up/Down does not appear to no-op against an invisible gas/meal/rest.
    const next =
      !showOpsStops && item.kind === "bonus"
        ? moveBonus(previous, item.bonus.BonusCode, direction)
        : moveRouteItem(previous, item.key, direction);
    if (next === previous) return;
    const rev = ++revision.current;
    publish(next);
    const bonusUpdates = includedOnLeg(next)
      .filter((bonus) => {
        const before = previous.bonuses.find(
          (bonusBefore) => bonusBefore.BonusCode === bonus.BonusCode,
        );
        return before != null && before.Ordinal !== bonus.Ordinal;
      })
      .map((bonus) => ({ BonusCode: bonus.BonusCode, Ordinal: bonus.Ordinal }));
    const stopUpdates = next.stops
      .filter((stop) => {
        const before = previous.stops.find(
          (stopBefore) => stopBefore.StopId === stop.StopId,
        );
        return before != null && before.Ordinal !== stop.Ordinal;
      })
      .map((stop) => ({ StopId: stop.StopId, Ordinal: stop.Ordinal }));
    try {
      if (bonusUpdates.length > 0) await persistOrdinals(bonusUpdates);
      if (stopUpdates.length > 0) await persistStopOrdinals(stopUpdates);
    } catch {
      setSaveError("Not saved");
      return;
    }
    try {
      await refreshHops(next, rev, "all");
      setSaveError(null);
    } catch {
      setSaveError("Drive times did not load");
    }
  }

  function onToggleOpsStops() {
    setShowOpsStops((current) => {
      const next = !current;
      writeLocalOpsStopsVisible(next);
      return next;
    });
  }

  async function onStopVisited(stop: OpsStop, visited: boolean) {
    const previous = snapshotRef.current;
    const next = setStopVisited(previous, stop.StopId, visited);
    if (next === previous) return;
    setItemExpanded(`stop:${stop.StopId}`, false);
    const rev = ++revision.current;
    publish(next);
    try {
      await persistStopVisited(stop.StopId, visited);
    } catch {
      setSaveError("Not saved");
      return;
    }
    try {
      await refreshHops(next, rev, "remaining");
      setSaveError(null);
    } catch {
      setSaveError("Drive times did not load");
    }
  }

  async function onStopDwell(stop: OpsStop, dwellMinutes: number) {
    const next = setStopDwell(snapshotRef.current, stop.StopId, dwellMinutes);
    publish(next);
    rememberRide(next);
    try {
      await persistStopDwell(
        stop.StopId,
        next.stops.find((item) => item.StopId === stop.StopId)?.DwellMinutes ??
          0,
      );
      setSaveError(null);
    } catch {
      setSaveError("Not saved");
    }
  }

  async function onStopScheduled(stop: OpsStop, scheduledMinutes: number) {
    const next = setStopScheduled(
      snapshotRef.current,
      stop.StopId,
      scheduledMinutes,
    );
    publish(next);
    rememberRide(next);
    try {
      await persistStopScheduled(
        stop.StopId,
        next.stops.find((item) => item.StopId === stop.StopId)
          ?.ScheduledMinutes ?? scheduledMinutes,
      );
      setSaveError(null);
    } catch {
      setSaveError("Not saved");
    }
  }

  async function onAddClockStop(stopType: "meal" | "rest") {
    const current = snapshotRef.current;
    const tempId = nextTempStopId(current);
    const next = addClockStop(current, stopType, tempId);
    const created = next.stops.find((stop) => stop.StopId === tempId);
    if (!created) return;
    const rev = ++revision.current;
    publish(next);
    rememberRide(next);
    try {
      const saved = await persistCreateStop({
        Leg: created.Leg,
        StopType: created.StopType,
        Ordinal: created.Ordinal,
        DwellMinutes: created.DwellMinutes,
        Visited: created.Visited,
        ScheduledMinutes: created.ScheduledMinutes,
      });
      const committed = replaceCreatedStop(snapshotRef.current, tempId, saved);
      publish(committed);
      rememberRide(committed);
      await refreshHops(committed, rev, "remaining");
      setSaveError(null);
    } catch {
      setSaveError("Not saved");
    }
  }

  async function onRemoveStop(stop: OpsStop) {
    const rev = ++revision.current;
    const next = removeStop(snapshotRef.current, stop.StopId);
    publish(next);
    try {
      await persistDeleteStop(stop.StopId);
    } catch {
      setSaveError("Not saved");
      return;
    }
    try {
      await refreshHops(next, rev, "remaining");
      setSaveError(null);
    } catch {
      setSaveError("Drive times did not load");
    }
  }

  async function onRecalculateStops() {
    const current = snapshotRef.current;
    if (current.hops.length === 0 && includedOnLeg(current).length >= 2) {
      setSaveError("Load drive times before recalculating stops");
      return;
    }
    const planned = recalculateOpsStops(current, milesToEmpty);
    const layover = rideSettingsOf(current).bonusLayoverMinutes;
    const optimistic = applyBonusLayoverDefault(
      replaceStopsForActiveLeg(
        current,
        planned.stops,
        planned.bonusOrdinals,
      ),
      layover,
    );
    const rev = ++revision.current;
    publish(optimistic);
    try {
      const saved = await persistReplaceStopsForLeg({
        leg: current.activeLeg,
        stops: planned.stops.map(
          ({ StopId: _id, ...rest }) => rest,
        ),
        bonusOrdinals: planned.bonusOrdinals,
      });
      await persistLayoverForLeg(current.activeLeg, layover);
      const committed = applyBonusLayoverDefault(
        replaceStopsForActiveLeg(
          snapshotRef.current,
          saved,
          planned.bonusOrdinals,
        ),
        layover,
      );
      publish(committed);
      await refreshHops(committed, rev, "all");
      setSaveError(null);
    } catch {
      setSaveError("Not saved");
    }
  }

  async function onSaveSettings(patch: Partial<RideSettings>) {
    const current = snapshotRef.current;
    const settings = normalizeRideSettings({
      ...rideSettingsOf(current),
      ...patch,
    });
    const next = setRideSettings(current, settings);
    publish(next);
    rememberRide(next);
    if (patch.gasMilesToEmpty != null) {
      setMilesToEmpty(settings.gasMilesToEmpty);
    }
    if (patch.gpsRefreshMinutes != null) {
      setGpsInterval(settings.gpsRefreshMinutes);
      writeGpsRefreshInterval(settings.gpsRefreshMinutes);
    }
    try {
      const saved = await persistSettings(settings);
      const committed = setRideSettings(snapshotRef.current, saved);
      publish(committed);
      rememberRide(committed);
      setSaveError(null);
    } catch {
      setSaveError("Not saved");
    }
  }

  async function onSwitchLeg(legNumber: number) {
    if (legNumber === snapshotRef.current.activeLeg) return;
    const rev = ++revision.current;
    const next = setActiveLeg(snapshotRef.current, legNumber);
    if (next === snapshotRef.current) return;
    publish(next);
    setFiguresReady(false);
    writeLegParam(legNumber);
    writeLocalLastLeg(legNumber);
    try {
      await refreshHops(next, rev, "all");
      setSaveError(null);
    } catch {
      setSaveError("Drive times did not load");
    }
  }

  async function onClearDirectionsCache(): Promise<CacheClearResult> {
    if (initialLoading.current && initialLoad.current) await initialLoad.current;
    const result = await clearCacheAndReloadHops({
      clearCache: clearDirectionsCache,
      memory: hopMemory,
      fetchHops,
      currentSnapshot: () => snapshotRef.current,
      onCleared: () => {
        // Drop results from loads that started before the clear.
        revision.current += 1;
        settledPlanned.current = null;
        setMissingHops(NO_MISSING_HOPS);
      },
    });
    if (result.kind === "clear-failed") return result;

    const current = snapshotRef.current;
    const plannedRequests = plannedHopRequests(current);
    const remainingRequests = remainingHopRequests(current);
    settlePlanned(plannedRequests);
    settleRemaining(remainingRequests);
    settledRevision.current = revision.current;
    publish(
      setRemainingHops(
        setPlannedHops(current, hopMemory.hopsFor(plannedRequests)),
        hopMemory.hopsFor(remainingRequests),
      ),
    );
    setFiguresReady(true);
    rememberRide();
    if (result.kind === "reload-failed") {
      needsDriveTimeRecovery.current = true;
      setSaveError(DRIVE_TIMES_ERROR);
    } else {
      needsDriveTimeRecovery.current = false;
      setSaveError((error) => (error === DRIVE_TIMES_ERROR ? null : error));
    }
    return result;
  }

  const view = glance(snapshot, now, {
    gpsMissingReason,
    liveGps,
  });
  const missingRideHops = figuresReady
    ? visibleMissingHops(snapshot, missingHops, hopMemory)
    : [];
  const routeItems = routeItemsOnLeg(snapshot);
  const visibleRouteItems = showOpsStops
    ? routeItems
    : routeItems.filter((item) => item.kind === "bonus");
  const upcomingItems = visibleRouteItems.filter((item) =>
    item.kind === "bonus" ? !item.bonus.Visited : !item.stop.Visited,
  );
  const visitedItems = visibleRouteItems.filter((item) =>
    item.kind === "bonus" ? item.bonus.Visited : item.stop.Visited,
  );
  const available = availableOnLeg(snapshot);
  const checklistItem =
    checklistKey == null
      ? null
      : (routeItems.find((item) => item.key === checklistKey) ?? null);
  const checklistStorageKey = `${snapshot.activeLeg}:${checklistKey}`;

  function confirmVisit() {
    if (!checklistItem) return;
    setChecklistKey(null);
    if (checklistItem.kind === "bonus") {
      void onVisited(checklistItem.bonus, true);
    } else {
      void onStopVisited(checklistItem.stop, true);
    }
  }

  function renderRouteItems(items: RouteItem[]) {
    return items.map((item) =>
      item.kind === "bonus" ? (
        <IncludedBonus
          key={item.key}
          expanded={Boolean(expandedItems[item.key])}
          onExpandedChange={(open) => setItemExpanded(item.key, open)}
          item={item}
          snapshot={snapshot}
          now={now}
          showOpsStops={showOpsStops}
          onInclude={onInclude}
          onVisited={(bonus, visited) => {
            if (visited) setChecklistKey(item.key);
            else void onVisited(bonus, false);
          }}
          onMove={onMove}
        />
      ) : (
        <IncludedOpsStop
          key={item.key}
          expanded={Boolean(expandedItems[item.key])}
          onExpandedChange={(open) => setItemExpanded(item.key, open)}
          item={item}
          snapshot={snapshot}
          now={now}
          milesToEmpty={milesToEmpty}
          onVisited={(stop, visited) => {
            if (visited) setChecklistKey(item.key);
            else void onStopVisited(stop, false);
          }}
          onDwell={onStopDwell}
          onScheduled={onStopScheduled}
          onRemove={onRemoveStop}
          onMove={onMove}
        />
      ),
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-3 py-4">
      {saveError ? (
        <p className="mb-3 text-lg text-red-600">{saveError}</p>
      ) : null}
      {offlineNotice ? (
        <p className="mb-3 text-lg text-neutral-700" role="status">
          Offline. Showing the last saved ride.
        </p>
      ) : null}
      <Glance view={view} ready={figuresReady} />
      <MissingHopWarning hops={missingRideHops} />

      {pendingPositions > 0 ? (
        <p className="mt-3 text-base text-neutral-700" role="status">
          {pendingPositions} GPS{" "}
          {pendingPositions === 1 ? "position" : "positions"} saved on this
          device, waiting to sync.
        </p>
      ) : null}

      <h2 className="mt-8 text-xl font-semibold">
        Upcoming: {upcomingItems.length}
      </h2>
      {upcomingItems.length === 0 ? (
        <p className="mt-2">No upcoming items.</p>
      ) : (
        renderRouteItems(upcomingItems)
      )}

      {!view?.nextStop ? (
        <p className="mt-3 text-2xl">No stops left</p>
      ) : null}

      <details className="ride-list mt-8">
        <summary>
          <h2 className="text-xl font-semibold">
            Visited: {visitedItems.length}
          </h2>
        </summary>
        {visitedItems.length === 0 ? (
          <p className="mt-2">No visited items.</p>
        ) : (
          renderRouteItems(visitedItems)
        )}
      </details>

      <details className="ride-list mt-8">
        <summary>
          <h2 className="text-xl font-semibold">Available: {available.length}</h2>
        </summary>
        {available.length === 0 ? (
          <p className="mt-2">No not included bonuses available.</p>
        ) : (
          available.map((bonus) => (
            <details
              key={bonus.BonusCode}
              className="stop-card"
              data-stop-type="bonus"
              open={openAvailable === bonus.BonusCode}
              onToggle={(event) => {
                const open = event.currentTarget.open;
                setOpenAvailable(open ? bonus.BonusCode : null);
              }}
            >
              <summary className="cursor-pointer py-3 text-lg">
                <strong>{bonus.BonusCode} | {bonus.BonusName}</strong> | {bonus.Points}p
                <ClosedHoursWarning bonus={bonus} at={now} />
              </summary>
              <div className="py-3 text-lg">
                <p>
                  {bonus.Description} | Hours: {bonus.AvailableHours}
                </p>
                <div className="stop-card-actions mt-4">
                  <button
                    type="button"
                    className="min-h-11 border border-neutral-400 px-4"
                    onClick={() => onInclude(bonus, true)}
                  >
                    Add
                  </button>
                </div>
                <StopLinks bonus={bonus} />
              </div>
            </details>
          ))
        )}
      </details>

      <details className="ride-list mt-8">
        <summary>
          <h2 className="text-xl font-semibold">Stops</h2>
        </summary>
        <div className="mt-4 flex flex-col items-start gap-4">
          <section className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-base">
              Miles to empty
              <NumberField
                label="Miles to empty"
                value={milesToEmpty}
                min={1}
                onConfirm={setMilesToEmpty}
              />
            </label>
            <button
              type="button"
              className="min-h-11 rounded bg-neutral-800 px-4 text-white"
              onClick={() => void onRecalculateStops()}
            >
              Recalculate all
            </button>
          </section>
          <button
            type="button"
            className="min-h-11 border border-neutral-400 px-4 text-lg"
            onClick={onToggleOpsStops}
          >
            {showOpsStops ? "Hide stops" : "Show stops"}
          </button>
          <div className="flex flex-wrap items-start gap-3">
            <button
              type="button"
              className="min-h-11 border border-neutral-400 px-4 text-lg"
              onClick={() => void onAddClockStop("meal")}
            >
              Add meal stop
            </button>
            <button
              type="button"
              className="min-h-11 border border-neutral-400 px-4 text-lg"
              onClick={() => void onAddClockStop("rest")}
            >
              Add rest stop
            </button>
          </div>
        </div>
      </details>

      <details className="ride-list mt-8">
        <summary>
          <h2 className="text-xl font-semibold">Admin</h2>
        </summary>
        <div className="mt-4 flex flex-col items-start gap-4">
          <RideSettingsFields
            settings={rideSettingsOf(snapshot)}
            gpsInterval={gpsInterval}
            onSave={onSaveSettings}
          />

          <LegPicker
            snapshot={snapshot}
            onSwitchLeg={onSwitchLeg}
          />

          <CacheClearControl onClear={onClearDirectionsCache} />
        </div>
      </details>

      {checklistItem ? (
        <VisitChecklistModal
          key={checklistStorageKey}
          type={
            checklistItem.kind === "bonus"
              ? "bonus"
              : checklistItem.stop.StopType
          }
          stopName={
            checklistItem.kind === "bonus"
              ? `${checklistItem.bonus.BonusCode} | ${checklistItem.bonus.BonusName}`
              : `${stopTypeLabel(checklistItem.stop.StopType)} stop | ${checklistItem.stop.DwellMinutes} min`
          }
          checks={checks[checklistStorageKey] ?? {}}
          onToggle={(item, checked) =>
            setChecks((current) => ({
              ...current,
              [checklistStorageKey]: {
                ...current[checklistStorageKey],
                [item]: checked,
              },
            }))
          }
          onVisit={confirmVisit}
          onClose={() => setChecklistKey(null)}
        />
      ) : null}
    </main>
  );
}

function RideSettingsFields({
  settings,
  gpsInterval,
  onSave,
}: {
  settings: RideSettings;
  gpsInterval: number | null;
  onSave: (patch: Partial<RideSettings>) => void;
}) {
  const gpsMinutes = gpsInterval ?? settings.gpsRefreshMinutes;
  return (
    <>
      <label className="flex flex-col gap-1 text-base">
        Gas miles to empty
        <NumberField
          label="Gas miles to empty"
          value={settings.gasMilesToEmpty}
          min={1}
          onConfirm={(value) => onSave({ gasMilesToEmpty: value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-base">
        Gas dwell (minutes)
        <NumberField
          label="Gas dwell (minutes)"
          value={settings.gasDwellMinutes}
          min={0}
          onConfirm={(value) => onSave({ gasDwellMinutes: value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-base">
        Meal time
        <ClockField
          label="Meal time"
          value={settings.mealScheduledMinutes}
          onConfirm={(value) => onSave({ mealScheduledMinutes: value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-base">
        Meal dwell (minutes)
        <NumberField
          label="Meal dwell (minutes)"
          value={settings.mealDwellMinutes}
          min={0}
          onConfirm={(value) => onSave({ mealDwellMinutes: value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-base">
        Rest time
        <ClockField
          label="Rest time"
          value={settings.restScheduledMinutes}
          onConfirm={(value) => onSave({ restScheduledMinutes: value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-base">
        Rest dwell (minutes)
        <NumberField
          label="Rest dwell (minutes)"
          value={settings.restDwellMinutes}
          min={0}
          onConfirm={(value) => onSave({ restDwellMinutes: value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-base">
        Bonus layover (minutes)
        <NumberField
          label="Bonus layover (minutes)"
          value={settings.bonusLayoverMinutes}
          min={0}
          onConfirm={(value) => onSave({ bonusLayoverMinutes: value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-base">
        Auto-refresh GPS
        <NumberField
          label="Auto-refresh GPS"
          value={gpsMinutes}
          min={0}
          max={MAX_GPS_REFRESH_MINUTES}
          displayValue={gpsIntervalLabel(gpsMinutes)}
          onConfirm={(value) => onSave({ gpsRefreshMinutes: value })}
        />
      </label>
    </>
  );
}

/** Collapsed + confirm — legs are not switched while riding. */
function LegPicker({
  snapshot,
  onSwitchLeg,
}: {
  snapshot: Snapshot;
  onSwitchLeg: (leg: number) => void;
}) {
  const legs = orderedLegs(snapshot);
  const [draft, setDraft] = useState(snapshot.activeLeg);

  useEffect(() => {
    setDraft(snapshot.activeLeg);
  }, [snapshot.activeLeg]);

  if (legs.length === 0) return null;

  const canSwitch = draft !== snapshot.activeLeg;

  return (
    <details className="mt-6 border-t border-neutral-300 pt-4 text-neutral-600">
      <summary className="cursor-pointer py-2 text-sm">Change leg</summary>
      <div className="mt-2 space-y-3 pb-4">
        <p className="text-sm">
          For setup only. Switching reloads the glance and hops for that leg.
        </p>
        <label className="flex flex-col gap-2 text-base">
          Leg
          <select
            className="min-h-11 border border-neutral-400 bg-white px-2 text-lg text-neutral-900"
            value={draft}
            onChange={(event) => setDraft(Number(event.target.value))}
          >
            {legs.map((leg) => (
              <option key={leg.Leg} value={leg.Leg}>
                {leg.Leg}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="min-h-11 border border-neutral-400 px-4 text-lg text-neutral-900 disabled:opacity-40"
          disabled={!canSwitch}
          onClick={() => onSwitchLeg(draft)}
        >
          Switch to leg {draft}
        </button>
      </div>
    </details>
  );
}

function ClosedHoursWarning({ bonus, at }: { bonus: Bonus; at: Date }) {
  const timeZone = resolveEtaTimeZone({
    latitude: bonus.Latitude,
    longitude: bonus.Longitude,
  });
  if (!hoursLookClosed(bonus.AvailableHours, at, timeZone)) return null;
  return (
    <p
      role="status"
      className="mt-2 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-base text-amber-900"
    >
      Looks closed
    </p>
  );
}

const MISSING_HOPS_SHOWN = 3;

export function MissingHopWarning({ hops }: { hops: HopRequest[] }) {
  if (hops.length === 0) return null;
  const labels = hops.slice(0, MISSING_HOPS_SHOWN).map(missingHopLabel);
  const more = hops.length - labels.length;
  return (
    <p
      role="status"
      className="mt-3 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-base text-amber-900"
    >
      <strong>Missing travel time:</strong> {labels.join(", ")}
      {more > 0 ? ` and ${more} more` : ""}. Ride times may be too short.
    </p>
  );
}

function Glance({ view, ready }: { view: Glance | null; ready: boolean }) {
  if (!view) {
    return <p className="text-2xl">Leg is not available.</p>;
  }
  const gpsMissing = ready && !view.gpsOk;
  const stale = !view.gpsOk ? view.staleFix : null;
  const cushionLabel = view.gpsOk
    ? view.cushion
    : stale
      ? stale.cushion
      : null;
  const cushionAhead = view.gpsOk
    ? view.cushionAhead
    : stale
      ? stale.cushionAhead
      : false;
  const remainingMiles = view.gpsOk
    ? view.remainingMiles
    : stale
      ? stale.remainingMiles
      : null;
  const remainingTime = view.gpsOk
    ? view.remainingTime
    : stale
      ? stale.remainingTime
      : null;
  return (
    <header>
      <p className="text-4xl font-semibold leading-tight">
        {view.timeLeft} |{" "}
        {!ready ? (
          "…"
        ) : cushionLabel != null ? (
          <span className={cushionAhead ? "text-green-700" : "text-red-600"}>
            {cushionLabel}
          </span>
        ) : (
          <span className="text-neutral-700">—</span>
        )}
      </p>
      <p className="mt-2 text-2xl">
        {!ready
          ? "R | …"
          : remainingMiles != null && remainingTime != null
            ? `R | ${remainingMiles}m | ${remainingTime} | ${view.remainingPoints}p`
            : `R | — | — | ${view.remainingPoints}p`}
      </p>
      {gpsMissing ? (
        <>
          <p className="mt-1 text-xl text-neutral-700">
            no GPS: {view.gpsReasonLabel}
            {stale ? " (last known position)" : ""}
          </p>
          {view.planFromNext ? (
            <p className="mt-1 text-xl text-neutral-700">
              from next: {view.planFromNext.miles}m | {view.planFromNext.time}{" "}
              (no GPS leg)
            </p>
          ) : null}
        </>
      ) : null}
      <p className="mt-1 text-2xl">
        {ready
          ? `T | ${view.totalMiles}m | ${view.totalTime} | ${view.totalPoints}p`
          : "T | …"}
      </p>
    </header>
  );
}

function IncludedBonus({
  item,
  expanded,
  onExpandedChange,
  snapshot,
  now,
  showOpsStops,
  onInclude,
  onVisited,
  onMove,
}: {
  item: Extract<RouteItem, { kind: "bonus" }>;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  snapshot: Snapshot;
  now: Date;
  showOpsStops: boolean;
  onInclude: (bonus: Bonus, include: boolean) => void;
  onVisited: (bonus: Bonus, visited: boolean) => void;
  onMove: (item: RouteItem, direction: "up" | "down") => void;
}) {
  const bonus = item.bonus;
  const route = stopRoute(snapshot, bonus.BonusCode);
  const arrival = eta(snapshot, bonus.BonusCode, now);
  const visitControl = visitControlFor(snapshot, item.key);
  const canUp = showOpsStops
    ? canMoveRouteItem(snapshot, item.key, "up")
    : canMoveUp(snapshot, bonus.BonusCode);
  const canDown = showOpsStops
    ? canMoveRouteItem(snapshot, item.key, "down")
    : canMoveDown(snapshot, bonus.BonusCode);
  return (
      <details
        className="stop-card"
        data-stop-type="bonus"
        open={expanded}
        onToggle={(event) => onExpandedChange(event.currentTarget.open)}
      >
      <summary
        className="cursor-pointer py-3 text-lg"
      >
        <strong>{bonus.BonusCode} | {bonus.BonusName}</strong> | {bonus.Points}p
        <ClosedHoursWarning bonus={bonus} at={arrival ?? now} />
      </summary>
      <div className="py-3 text-lg">
        <p>
          {bonus.Description} | Hours: {bonus.AvailableHours}
        </p>
        {route ? (
          <p className="mt-4">
            ETA:{" "}
            {arrival
              ? formatEtaClock(arrival, {
                  latitude: bonus.Latitude,
                  longitude: bonus.Longitude,
                })
              : ""}
            <br />
            From previous: {formatHopTime(route.travelTimeMinutes)},{" "}
            {route.distanceMiles}m
            <br />
            Running total: {formatHopTime(route.runningTravelTimeMinutes)},{" "}
            {route.runningDistanceMiles}m
          </p>
        ) : null}
        <div className="stop-card-actions stop-card-button-row mt-4 flex flex-nowrap items-center gap-2 sm:gap-3">
          {visitControl ? (
            <button
              type="button"
              className="min-h-11 border border-neutral-400 px-4"
              onClick={() => onVisited(bonus, visitControl === "visit")}
            >
              {visitControl === "visit" ? "Visit" : "Return"}
            </button>
          ) : null}
          <button
            type="button"
            className="min-h-11 min-w-11 border border-neutral-400 px-3 disabled:opacity-40"
            disabled={!canUp}
            onClick={() => onMove(item, "up")}
          >
            Up
          </button>
          <button
            type="button"
            className="min-h-11 min-w-11 border border-neutral-400 px-3 disabled:opacity-40"
            disabled={!canDown}
            onClick={() => onMove(item, "down")}
          >
            Down
          </button>
          <button
            type="button"
            className="ml-auto min-h-11 border border-red-700 px-4 text-red-700"
            onClick={() => onInclude(bonus, false)}
          >
            Remove
          </button>
        </div>
        <StopLinks bonus={bonus} />
      </div>
    </details>
  );
}

function IncludedOpsStop({
  item,
  expanded,
  onExpandedChange,
  snapshot,
  now,
  milesToEmpty,
  onVisited,
  onDwell,
  onScheduled,
  onRemove,
  onMove,
}: {
  item: Extract<RouteItem, { kind: "stop" }>;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  snapshot: Snapshot;
  now: Date;
  milesToEmpty: number;
  onVisited: (stop: OpsStop, visited: boolean) => void;
  onDwell: (stop: OpsStop, minutes: number) => void;
  onScheduled: (stop: OpsStop, minutes: number) => void;
  onRemove: (stop: OpsStop) => void;
  onMove: (item: RouteItem, direction: "up" | "down") => void;
}) {
  const stop = item.stop;
  const showMealRestEta = usesOpsDisplayEta(stop.StopType);
  const showGasEta = stop.StopType === "gas";
  const arrival = showMealRestEta
    ? etaForRouteItem(snapshot, item.key, now, milesToEmpty)
    : showGasEta
      ? estimateGasEta(snapshot, item.key, now, milesToEmpty)
      : null;
  const coords =
    showMealRestEta || showGasEta
      ? coordsForRouteItem(snapshot, item, milesToEmpty)
      : null;
  const timeZone =
    coords != null
      ? resolveEtaTimeZone({
          latitude: coords.latitude,
          longitude: coords.longitude,
        })
      : null;
  // Title period follows the display ETA so Up/Down into another window updates it.
  const title = opsStopTitle(stop, { arrival, timeZone });
  const visitControl = visitControlFor(snapshot, item.key);
  return (
      <details
        className="stop-card"
        data-stop-type={stop.StopType}
        open={expanded}
        onToggle={(event) => onExpandedChange(event.currentTarget.open)}
      >
      <summary
        className="cursor-pointer py-3 text-lg"
      >
        <strong>{title}</strong> | {stop.DwellMinutes} min
      </summary>
      <div className="py-3 text-lg">
        {arrival && coords ? (
          <p className="mt-4">
            ETA:{" "}
            {formatEtaClock(arrival, {
              latitude: coords.latitude,
              longitude: coords.longitude,
            })}
          </p>
        ) : null}
        {stop.StopType === "meal" || stop.StopType === "rest" ? (
          <label className="mt-4 flex items-center gap-2">
            Time
            <ClockField
              label="Time"
              value={scheduledMinutesFor(stop, snapshot)}
              onConfirm={(minutes) => onScheduled(stop, minutes)}
            />
          </label>
        ) : null}
        <label className="stop-card-dwell mt-4 flex items-center gap-2">
          Dwell
          <NumberField
            label="Dwell"
            value={stop.DwellMinutes}
            min={0}
            onConfirm={(minutes) => onDwell(stop, minutes)}
          />
        </label>
        <div className="stop-card-actions stop-card-button-row mt-4 flex flex-nowrap items-center gap-2 sm:gap-3">
          {visitControl ? (
            <button
              type="button"
              className="min-h-11 border border-neutral-400 px-4"
              onClick={() => onVisited(stop, visitControl === "visit")}
            >
              {visitControl === "visit" ? "Visit" : "Return"}
            </button>
          ) : null}
          <button
            type="button"
            className="min-h-11 min-w-11 border border-neutral-400 px-3 disabled:opacity-40"
            disabled={!canMoveRouteItem(snapshot, item.key, "up")}
            onClick={() => onMove(item, "up")}
          >
            Up
          </button>
          <button
            type="button"
            className="min-h-11 min-w-11 border border-neutral-400 px-3 disabled:opacity-40"
            disabled={!canMoveRouteItem(snapshot, item.key, "down")}
            onClick={() => onMove(item, "down")}
          >
            Down
          </button>
          <button
            type="button"
            className="ml-auto min-h-11 border border-red-700 px-4 text-red-700"
            onClick={() => onRemove(stop)}
          >
            Remove
          </button>
        </div>
      </div>
    </details>
  );
}

function StopLinks({ bonus }: { bonus: Bonus }) {
  const maps = mapsSearchUrl(bonus);
  const waze = wazeUrl(bonus);
  if (!maps || !waze) return null;
  return (
    <div className="mt-4 flex gap-3">
      <a
        className="inline-flex min-h-11 flex-1 items-center justify-center bg-blue-600 text-white"
        href={maps}
        target="_blank"
        rel="noopener noreferrer"
      >
        Maps
      </a>
      <a
        className="inline-flex min-h-11 flex-1 items-center justify-center bg-teal-700 text-white"
        href={waze}
        target="_blank"
        rel="noopener noreferrer"
      >
        Waze
      </a>
    </div>
  );
}
