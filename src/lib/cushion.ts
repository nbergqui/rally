import {
  type Bonus,
  type Hop,
  type Snapshot,
  activeLegRecord,
  includedOnLeg,
  unvisitedIncluded,
} from "./snapshot";
import {
  bonusKey,
  coordsForRouteItem,
  dwellMinutesOnAllStops,
  dwellMinutesOnUnvisitedStops,
  gasHopPosition,
  routeItemsOnLeg,
  unvisitedRouteItems,
  usesOpsDisplayEta,
  type RouteItem,
} from "./stops";

function nonNegMinutes(value: number | null | undefined): number {
  return Math.max(0, value || 0);
}

export type StopRoute = {
  distanceMiles: number;
  travelTimeMinutes: number;
  runningDistanceMiles: number;
  runningTravelTimeMinutes: number;
};

/** Why a GPS fix was not available. Keeps GeolocationPositionError codes out of the UI. */
export type GpsMissingReason =
  | "denied"
  | "timeout"
  | "unavailable"
  | "unsupported"
  | "unknown";

export type PlanFromNext = {
  miles: number;
  time: string;
};

type GlanceShared = {
  legNumber: number;
  timeLeft: string;
  remainingPoints: number;
  totalMiles: number;
  totalTime: string;
  totalPoints: number;
  nextStop: RouteItem | null;
};

/** GPS present (or nothing left to ride): remaining and cushion are known. */
export type GlanceWithGps = GlanceShared & {
  gpsOk: true;
  cushion: string;
  cushionAhead: boolean;
  remainingMiles: number;
  remainingTime: string;
};

/**
 * Live GPS missing while stops remain. Still show the honest “no GPS” line.
 * - No stored position: remaining/cushion stay unknown; plan-from-next is the
 *   chain from the first unvisited stop onward (excludes the missing GPS hop).
 * - Stored/stale position: remaining/cushion use that fix for hop math, but
 *   the UI still says there is no live GPS.
 */
export type GlanceWithoutGps = GlanceShared & {
  gpsOk: false;
  gpsReason: GpsMissingReason;
  gpsReasonLabel: string;
  planFromNext: PlanFromNext | null;
  staleFix: {
    cushion: string;
    cushionAhead: boolean;
    remainingMiles: number;
    remainingTime: string;
  } | null;
};

export type Glance = GlanceWithGps | GlanceWithoutGps;

export type GlanceOptions = {
  gpsMissingReason?: GpsMissingReason;
  /**
   * True only for a fresh geolocation fix on this page load.
   * Defaults to whether `snapshot.position` is set (legacy call sites).
   */
  liveGps?: boolean;
};

export type LegWindow = {
  timeLeft: string;
  referenceTime: string;
};

export function gpsMissingReasonLabel(reason: GpsMissingReason): string {
  switch (reason) {
    case "denied":
      return "permission denied";
    case "timeout":
      return "timed out";
    case "unavailable":
      return "unavailable";
    case "unsupported":
      return "not supported";
    case "unknown":
      return "unavailable";
  }
}

/** Map `GeolocationPositionError.code`, or `null` when the API is absent. */
export function gpsMissingReasonFromCode(
  code: number | null,
): GpsMissingReason {
  if (code === null) return "unsupported";
  switch (code) {
    case 1:
      return "denied";
    case 2:
      return "unavailable";
    case 3:
      return "timeout";
    default:
      return "unknown";
  }
}

/** Hours and minutes are not zero-padded. Seconds are truncated. */
export function legWindow(snapshot: Snapshot, now: Date): LegWindow | null {
  const leg = activeLegRecord(snapshot);
  if (!leg?.StartTime || !leg.CheckpointTime) return null;

  const currentTime = now;
  const checkpointTime = new Date(leg.CheckpointTime);
  const startTime = new Date(leg.StartTime);
  const referenceTime =
    startTime > currentTime ? leg.StartTime : currentTime.toISOString();
  const timeDiffMs =
    checkpointTime.getTime() - new Date(referenceTime).getTime();
  if (timeDiffMs <= 0) {
    return { timeLeft: "0h 0m", referenceTime };
  }
  const hours = Math.floor(timeDiffMs / (1000 * 60 * 60));
  const minutes = Math.floor((timeDiffMs / (1000 * 60)) % 60);
  return { timeLeft: `${hours}h ${minutes}m`, referenceTime };
}

function parseClock(label: string): number {
  const [hoursPart, minutesPart] = label.split("h ");
  const hours = parseInt(hoursPart, 10);
  const minutes = parseInt(minutesPart.replace("m", ""), 10);
  return hours * 60 + minutes;
}

function formatHoursMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}

function sumTravel(hops: Hop[]): number {
  return hops.reduce((sum, hop) => sum + hop.travelTimeMinutes, 0);
}

function sumDistance(hops: Hop[]): number {
  return hops.reduce((sum, hop) => sum + hop.distanceMiles, 0);
}

export function remainingMinutes(snapshot: Snapshot): number {
  return Math.round(
    sumTravel(snapshot.remainingHops) +
      unvisitedIncluded(snapshot).reduce(
        (sum, bonus) => sum + nonNegMinutes(bonus.LayoverMinutes),
        0,
      ) +
      dwellMinutesOnUnvisitedStops(snapshot),
  );
}

export function totalMinutes(snapshot: Snapshot): number {
  return Math.round(
    sumTravel(snapshot.hops) +
      includedOnLeg(snapshot).reduce(
        (sum, bonus) => sum + nonNegMinutes(bonus.LayoverMinutes),
        0,
      ) +
      dwellMinutesOnAllStops(snapshot),
  );
}

export function remainingDistance(snapshot: Snapshot): number {
  return Math.round(sumDistance(snapshot.remainingHops));
}

export function totalDistance(snapshot: Snapshot): number {
  return Math.round(sumDistance(snapshot.hops));
}

export function remainingPoints(snapshot: Snapshot): number {
  return unvisitedIncluded(snapshot).reduce(
    (sum, bonus) => sum + bonus.Points,
    0,
  );
}

export function totalPoints(snapshot: Snapshot): number {
  return includedOnLeg(snapshot).reduce((sum, bonus) => sum + bonus.Points, 0);
}

function formatCushion(diffMinutes: number): { label: string; ahead: boolean } {
  const absDiffMinutes = Math.abs(diffMinutes);
  const diffHours = Math.floor(absDiffMinutes / 60);
  const diffMins = absDiffMinutes % 60;
  const sign = diffMinutes >= 0 ? "+" : "-";
  return {
    label: `${sign}${diffHours.toString().padStart(2, "0")}h ${diffMins
      .toString()
      .padStart(2, "0")}m`,
    ahead: diffMinutes >= 0,
  };
}

export function cushionLabel(
  snapshot: Snapshot,
  now: Date,
): { label: string; ahead: boolean } | null {
  const window = legWindow(snapshot, now);
  if (!window) return null;
  return formatCushion(
    parseClock(window.timeLeft) - remainingMinutes(snapshot),
  );
}

/**
 * Planned hops between consecutive unvisited bonuses, plus layover on every
 * unvisited bonus and dwell on every unvisited ops stop. Does not include a
 * GPS→first hop, so this is a floor on remaining drive when the fix is
 * missing—not a full remaining estimate.
 */
export function plannedRemainingFromUnvisited(snapshot: Snapshot): {
  minutes: number;
  miles: number;
} {
  const unvisited = unvisitedIncluded(snapshot);
  let travel = 0;
  let miles = 0;
  for (let i = 0; i < unvisited.length - 1; i++) {
    const hop = hopBetween(
      snapshot.hops,
      unvisited[i].BonusCode,
      unvisited[i + 1].BonusCode,
    );
    if (hop) {
      travel += hop.travelTimeMinutes;
      miles += hop.distanceMiles;
    }
  }
  const layover = unvisited.reduce(
    (sum, bonus) => sum + nonNegMinutes(bonus.LayoverMinutes),
    0,
  );
  return {
    minutes: Math.round(travel + layover + dwellMinutesOnUnvisitedStops(snapshot)),
    miles: Math.round(miles),
  };
}

/**
 * Next stop for the glance box: first unvisited *bonus* only.
 * Gas / meal / rest never appear here (they stay in the Included list).
 */
export function nextStop(snapshot: Snapshot): RouteItem | null {
  const bonus = unvisitedIncluded(snapshot)[0];
  if (!bonus) return null;
  return {
    kind: "bonus",
    key: bonusKey(bonus.BonusCode),
    ordinal: bonus.Ordinal,
    bonus,
  };
}

export function glance(
  snapshot: Snapshot,
  now: Date,
  gpsMissingReasonOrOptions: GpsMissingReason | GlanceOptions = "unknown",
): Glance | null {
  const options: GlanceOptions =
    typeof gpsMissingReasonOrOptions === "string"
      ? { gpsMissingReason: gpsMissingReasonOrOptions }
      : gpsMissingReasonOrOptions;
  const gpsMissingReason = options.gpsMissingReason ?? "unknown";
  const liveGps = options.liveGps ?? snapshot.position != null;

  const window = legWindow(snapshot, now);
  if (!window) return null;

  const shared: GlanceShared = {
    legNumber: snapshot.activeLeg,
    timeLeft: window.timeLeft,
    remainingPoints: remainingPoints(snapshot),
    totalMiles: totalDistance(snapshot),
    totalTime: formatHoursMinutes(totalMinutes(snapshot)),
    totalPoints: totalPoints(snapshot),
    nextStop: nextStop(snapshot),
  };

  // GPS is only required while unvisited bonuses remain (ops stops have no drive).
  const unvisitedBonuses = unvisitedIncluded(snapshot);
  const liveGpsMissing = !liveGps && unvisitedBonuses.length > 0;

  if (liveGpsMissing) {
    const planned = plannedRemainingFromUnvisited(snapshot);
    const planFromNext: PlanFromNext = {
      miles: planned.miles,
      time: formatHoursMinutes(planned.minutes),
    };

    if (snapshot.position) {
      const cushion = formatCushion(
        parseClock(window.timeLeft) - remainingMinutes(snapshot),
      );
      return {
        ...shared,
        gpsOk: false,
        gpsReason: gpsMissingReason,
        gpsReasonLabel: gpsMissingReasonLabel(gpsMissingReason),
        planFromNext: null,
        staleFix: {
          cushion: cushion.label,
          cushionAhead: cushion.ahead,
          remainingMiles: remainingDistance(snapshot),
          remainingTime: formatHoursMinutes(remainingMinutes(snapshot)),
        },
      };
    }

    return {
      ...shared,
      gpsOk: false,
      gpsReason: gpsMissingReason,
      gpsReasonLabel: gpsMissingReasonLabel(gpsMissingReason),
      planFromNext,
      staleFix: null,
    };
  }

  const cushion = formatCushion(
    parseClock(window.timeLeft) - remainingMinutes(snapshot),
  );
  return {
    ...shared,
    gpsOk: true,
    cushion: cushion.label,
    cushionAhead: cushion.ahead,
    remainingMiles: remainingDistance(snapshot),
    remainingTime: formatHoursMinutes(remainingMinutes(snapshot)),
  };
}

function hopTo(hops: Hop[], bonusCode: string): Hop | undefined {
  return hops.find((hop) => hop.toBonusCode === bonusCode);
}

function hopBetween(
  hops: Hop[],
  fromBonusCode: string,
  toBonusCode: string,
): Hop | undefined {
  return hops.find(
    (hop) =>
      hop.fromBonusCode === fromBonusCode && hop.toBonusCode === toBonusCode,
  );
}

function firstUnvisitedBonusIndex(unvisited: RouteItem[]): number {
  return unvisited.findIndex((item) => item.kind === "bonus");
}

function leavesVisitedIncluded(
  snapshot: Snapshot,
  fromBonusCode: string,
): boolean {
  return includedOnLeg(snapshot).some(
    (bonus) => bonus.BonusCode === fromBonusCode && bonus.Visited,
  );
}

/**
 * Inbound hop for an unvisited bonus along the remaining chain:
 * GPS→first unvisited when a position is loaded; otherwise the hop from the
 * previous unvisited bonus (prefer `remainingHops`, then planned `hops`).
 * Never uses a hop that leaves a visited included stop.
 */
function hopIntoUnvisitedBonus(
  snapshot: Snapshot,
  unvisited: RouteItem[],
  bonusIndex: number,
): Hop | undefined {
  const item = unvisited[bonusIndex];
  if (!item || item.kind !== "bonus") return undefined;

  const firstBonusIndex = firstUnvisitedBonusIndex(unvisited);
  if (snapshot.position != null && bonusIndex === firstBonusIndex) {
    return hopTo(snapshot.remainingHops, item.bonus.BonusCode);
  }

  let previousBonusCode: string | null = null;
  for (let i = bonusIndex - 1; i >= 0; i--) {
    const prior = unvisited[i];
    if (prior.kind === "bonus") {
      previousBonusCode = prior.bonus.BonusCode;
      break;
    }
  }
  if (previousBonusCode) {
    return (
      hopBetween(
        snapshot.remainingHops,
        previousBonusCode,
        item.bonus.BonusCode,
      ) ??
      hopBetween(snapshot.hops, previousBonusCode, item.bonus.BonusCode)
    );
  }

  // First unvisited, no GPS: allow a planned inbound hop (e.g. START_PAD→A)
  // only when it does not leave a visited included bonus.
  const planned = hopTo(snapshot.hops, item.bonus.BonusCode);
  if (!planned || leavesVisitedIncluded(snapshot, planned.fromBonusCode)) {
    return undefined;
  }
  return planned;
}

/**
 * Per-item hop detail for bonuses and ops stops. Ops stops are zero-distance
 * placeholders: travel/miles on the item itself are 0; running totals include
 * prior bonus hops plus prior layovers/dwells. After a visit, every unvisited
 * bonus hop comes from the remaining chain (GPS→first, then unvisited→unvisited),
 * not from planned hops that leave visited stops.
 */
export function routeItemDetail(
  snapshot: Snapshot,
  key: string,
): StopRoute | null {
  const unvisited = unvisitedRouteItems(snapshot);
  const itemIndex = unvisited.findIndex((item) => item.key === key);
  if (itemIndex === -1) return null;

  const item = unvisited[itemIndex];

  let legDistance = 0;
  let legTravel = 0;

  if (item.kind === "bonus") {
    if (!item.bonus.Latitude || !item.bonus.Longitude) return null;
    const route = hopIntoUnvisitedBonus(snapshot, unvisited, itemIndex);
    if (!route) return null;
    legDistance = route.distanceMiles;
    legTravel = route.travelTimeMinutes;
  }

  let runningDistanceMiles = 0;
  let runningTravelTimeMinutes = 0;
  for (let i = 0; i <= itemIndex; i++) {
    const current = unvisited[i];
    if (current.kind === "bonus") {
      const currentRoute = hopIntoUnvisitedBonus(snapshot, unvisited, i);
      if (currentRoute) {
        runningDistanceMiles += currentRoute.distanceMiles;
        runningTravelTimeMinutes += currentRoute.travelTimeMinutes;
      }
      if (i < itemIndex) {
        runningTravelTimeMinutes += nonNegMinutes(current.bonus.LayoverMinutes);
      }
    } else if (i < itemIndex) {
      runningTravelTimeMinutes += nonNegMinutes(current.stop.DwellMinutes);
    }
  }

  return {
    distanceMiles: Math.round(legDistance),
    travelTimeMinutes: legTravel,
    runningDistanceMiles: Math.round(runningDistanceMiles),
    runningTravelTimeMinutes: Number(runningTravelTimeMinutes.toFixed(2)),
  };
}

/**
 * Per-bonus hop detail (legacy key = BonusCode). Prefer routeItemDetail for
 * unified bonus/stop keys.
 */
export function stopRoute(
  snapshot: Snapshot,
  bonusCode: string,
): StopRoute | null {
  return routeItemDetail(snapshot, `bonus:${bonusCode}`);
}

/** ETA zone coords for a route item key. */
export function etaZoneCoords(
  snapshot: Snapshot,
  key: string,
  milesToEmpty?: number,
): { latitude: number | null; longitude: number | null } {
  const item =
    unvisitedRouteItems(snapshot).find((entry) => entry.key === key) ??
    routeItemsOnLeg(snapshot).find((entry) => entry.key === key);
  if (!item) return { latitude: null, longitude: null };
  return coordsForRouteItem(snapshot, item, milesToEmpty);
}

/**
 * Travel minutes the bonus prefix uses for the segment into `next`.
 * Open hop (next is first unvisited bonus with GPS): remaining GPS hop.
 * Otherwise: planned Azure minutes between prev and next.
 */
function hopTravelForBonusSegment(
  snapshot: Snapshot,
  prev: Bonus,
  next: Bonus,
): { travelMinutes: number; distanceMiles: number } | null {
  const first = unvisitedIncluded(snapshot)[0];
  if (first?.BonusCode === next.BonusCode && snapshot.position != null) {
    const open = hopTo(snapshot.remainingHops, next.BonusCode);
    if (open && open.distanceMiles > 0 && open.travelTimeMinutes > 0) {
      return {
        travelMinutes: open.travelTimeMinutes,
        distanceMiles: open.distanceMiles,
      };
    }
  }
  const planned =
    hopBetween(snapshot.remainingHops, prev.BonusCode, next.BonusCode) ??
    hopBetween(snapshot.hops, prev.BonusCode, next.BonusCode);
  if (!planned || planned.distanceMiles <= 0 || planned.travelTimeMinutes <= 0) {
    return null;
  }
  return {
    travelMinutes: planned.travelTimeMinutes,
    distanceMiles: planned.distanceMiles,
  };
}

/**
 * Unvisited ops dwell minutes strictly after bonus A and strictly before
 * this stop in Included list order. Fields only — never ops ETA clocks.
 */
function opsDwellsBetweenBonusAndStop(
  snapshot: Snapshot,
  prevBonusCode: string,
  stopKeyValue: string,
): number {
  const items = routeItemsOnLeg(snapshot);
  const prevIndex = items.findIndex(
    (entry) =>
      entry.kind === "bonus" && entry.bonus.BonusCode === prevBonusCode,
  );
  const stopIndex = items.findIndex((entry) => entry.key === stopKeyValue);
  if (prevIndex < 0 || stopIndex < 0 || stopIndex <= prevIndex) return 0;
  let sum = 0;
  for (let i = prevIndex + 1; i < stopIndex; i++) {
    const entry = items[i];
    if (entry.kind === "stop" && !entry.stop.Visited) {
      sum += nonNegMinutes(entry.stop.DwellMinutes);
    }
  }
  return sum;
}

/**
 * Display-only gas ETA: departure(A) + mileFraction × hopTravel(A→B) +
 * unvisited ops dwells strictly between A and this gas. Never feeds cushion,
 * remaining, totals, or bonus ETAs.
 */
export function estimateGasEta(
  snapshot: Snapshot,
  key: string,
  now: Date,
  milesToEmpty?: number,
): Date | null {
  const window = legWindow(snapshot, now);
  if (!window) return null;
  const pos = gasHopPosition(snapshot, key, milesToEmpty);
  if (!pos) return null;
  const prevArrival = eta(snapshot, pos.prev.BonusCode, now);
  if (!prevArrival) return null;

  const hop = hopTravelForBonusSegment(snapshot, pos.prev, pos.next);
  if (!hop) return null;

  // Prefer planned miles-from-prev against the hop the prefix uses; fall
  // back to the placement fraction when distances differ (open GPS hop).
  const fraction =
    hop.distanceMiles === pos.hop.distanceMiles
      ? Math.min(1, Math.max(0, pos.fraction))
      : Math.min(1, Math.max(0, pos.milesFromPrev / hop.distanceMiles));

  const dwellBefore = opsDwellsBetweenBonusAndStop(
    snapshot,
    pos.prev.BonusCode,
    key,
  );
  return new Date(
    prevArrival.getTime() +
      nonNegMinutes(pos.prev.LayoverMinutes) * 60 * 1000 +
      fraction * hop.travelMinutes * 60 * 1000 +
      dwellBefore * 60 * 1000,
  );
}

/** Zero-padded, matching the per-stop lines on the current screen. */
export function formatHopTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return `${hours.toString().padStart(2, "0")}h ${mins
    .toString()
    .padStart(2, "0")}m`;
}

export function eta(snapshot: Snapshot, bonusCode: string, now: Date): Date | null {
  return etaForRouteItem(snapshot, `bonus:${bonusCode}`, now);
}

function previousUnvisitedItem(
  snapshot: Snapshot,
  key: string,
): RouteItem | null {
  const items = unvisitedRouteItems(snapshot);
  const index = items.findIndex((entry) => entry.key === key);
  if (index <= 0) return null;
  return items[index - 1] ?? null;
}

/** Display ETA for any unvisited Included row (ops clocks are views only). */
function displayEtaForItem(
  snapshot: Snapshot,
  item: RouteItem,
  now: Date,
  milesToEmpty?: number,
): Date | null {
  if (item.kind === "bonus") {
    return eta(snapshot, item.bonus.BonusCode, now);
  }
  if (item.stop.StopType === "gas") {
    return estimateGasEta(snapshot, item.key, now, milesToEmpty);
  }
  return etaForRouteItem(snapshot, item.key, now, milesToEmpty);
}

export function etaForRouteItem(
  snapshot: Snapshot,
  key: string,
  now: Date,
  milesToEmpty?: number,
): Date | null {
  const window = legWindow(snapshot, now);
  if (!window) return null;

  // Visited rows leave the arrival walk — no frozen ops clock.
  const item = unvisitedRouteItems(snapshot).find((entry) => entry.key === key);
  if (!item) return null;

  // Meal/rest display ETA = previous Included item’s ETA + that item’s
  // layover (bonus) or dwell (ops). Info only; never feeds the prefix.
  if (item.kind === "stop" && usesOpsDisplayEta(item.stop.StopType)) {
    const prev = previousUnvisitedItem(snapshot, key);
    if (!prev) return null;
    const prevEta = displayEtaForItem(snapshot, prev, now, milesToEmpty);
    if (!prevEta) return null;
    const addMinutes =
      prev.kind === "bonus"
        ? nonNegMinutes(prev.bonus.LayoverMinutes)
        : nonNegMinutes(prev.stop.DwellMinutes);
    return new Date(prevEta.getTime() + addMinutes * 60 * 1000);
  }

  // Bonus (and any non-meal/rest key): itemized unvisited prefix cut at arrival.
  const route = routeItemDetail(snapshot, key);
  if (!route) return null;
  const refTime = new Date(window.referenceTime);
  return new Date(
    refTime.getTime() + route.runningTravelTimeMinutes * 60 * 1000,
  );
}
