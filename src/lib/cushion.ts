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
  flankingBonuses,
  gasHopPosition,
  routeItemsOnLeg,
  unvisitedRouteItems,
  usesHalfwayBonusEta,
  type RouteItem,
} from "./stops";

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
        (sum, bonus) => sum + bonus.LayoverMinutes,
        0,
      ) +
      dwellMinutesOnUnvisitedStops(snapshot),
  );
}

export function totalMinutes(snapshot: Snapshot): number {
  return Math.round(
    sumTravel(snapshot.hops) +
      includedOnLeg(snapshot).reduce(
        (sum, bonus) => sum + bonus.LayoverMinutes,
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
    (sum, bonus) => sum + bonus.LayoverMinutes,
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

/**
 * Per-item hop detail for bonuses and ops stops. Ops stops are zero-distance
 * placeholders: travel/miles on the item itself are 0; running totals include
 * prior bonus hops plus prior layovers/dwells. The first unvisited *bonus*
 * uses the GPS hop when a position is loaded.
 */
export function routeItemDetail(
  snapshot: Snapshot,
  key: string,
): StopRoute | null {
  const unvisited = unvisitedRouteItems(snapshot);
  const itemIndex = unvisited.findIndex((item) => item.key === key);
  if (itemIndex === -1) return null;

  const item = unvisited[itemIndex];
  const firstBonusIndex = firstUnvisitedBonusIndex(unvisited);

  let legDistance = 0;
  let legTravel = 0;

  if (item.kind === "bonus") {
    if (!item.bonus.Latitude || !item.bonus.Longitude) return null;
    const useGps =
      snapshot.position != null && itemIndex === firstBonusIndex;
    const route = useGps
      ? hopTo(snapshot.remainingHops, item.bonus.BonusCode)
      : hopTo(snapshot.hops, item.bonus.BonusCode);
    if (!route) return null;
    legDistance = route.distanceMiles;
    legTravel = route.travelTimeMinutes;
  }

  let runningDistanceMiles = 0;
  let runningTravelTimeMinutes = 0;
  for (let i = 0; i <= itemIndex; i++) {
    const current = unvisited[i];
    if (current.kind === "bonus") {
      const useGps =
        snapshot.position != null && i === firstBonusIndex;
      const currentRoute = useGps
        ? hopTo(snapshot.remainingHops, current.bonus.BonusCode)
        : hopTo(snapshot.hops, current.bonus.BonusCode);
      if (currentRoute) {
        runningDistanceMiles += currentRoute.distanceMiles;
        runningTravelTimeMinutes += currentRoute.travelTimeMinutes;
      }
      if (i < itemIndex) {
        runningTravelTimeMinutes += current.bonus.LayoverMinutes || 0;
      }
    } else if (i < itemIndex) {
      runningTravelTimeMinutes += current.stop.DwellMinutes || 0;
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
 * Display-only gas ETA: hop mph between flanking bonuses, applied to the
 * estimated miles from the previous bonus to this gas. Does not feed cushion,
 * remaining, or other rally timing math.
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

  // mph = distance / hours; minutes = miles / mph * 60
  //      = miles * travelMinutes / hopMiles
  const travelMinutes =
    (pos.milesFromPrev / pos.hop.distanceMiles) * pos.hop.travelTimeMinutes;
  return new Date(
    prevArrival.getTime() +
      (pos.prev.LayoverMinutes || 0) * 60 * 1000 +
      travelMinutes * 60 * 1000,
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

/**
 * Unvisited gas stops on the same bonus hop that sit before `key`.
 * Meal/rest ETAs read these. Gas ETAs never call back into this path.
 */
function gasesBeforeOnHop(
  snapshot: Snapshot,
  key: string,
  prevCode: string,
  nextCode: string,
): { key: string; dwellMinutes: number }[] {
  const items = routeItemsOnLeg(snapshot);
  const index = items.findIndex((entry) => entry.key === key);
  if (index < 0) return [];
  const gases: { key: string; dwellMinutes: number }[] = [];
  for (let i = 0; i < index; i++) {
    const entry = items[i];
    if (entry.kind !== "stop" || entry.stop.StopType !== "gas") continue;
    if (entry.stop.Visited) continue;
    const flanks = flankingBonuses(snapshot, entry.key);
    if (
      flanks.prev?.BonusCode !== prevCode ||
      flanks.next?.BonusCode !== nextCode
    ) {
      continue;
    }
    gases.push({
      key: entry.key,
      dwellMinutes: entry.stop.DwellMinutes || 0,
    });
  }
  return gases;
}

/** Next unvisited gas in list order, stopping at the next bonus. */
function nextListedGasKey(snapshot: Snapshot, key: string): string | null {
  const items = routeItemsOnLeg(snapshot);
  const index = items.findIndex((entry) => entry.key === key);
  if (index < 0) return null;
  for (let i = index + 1; i < items.length; i++) {
    const entry = items[i];
    if (entry.kind === "bonus") return null;
    if (
      entry.kind === "stop" &&
      entry.stop.StopType === "gas" &&
      !entry.stop.Visited
    ) {
      return entry.key;
    }
  }
  return null;
}

/**
 * A meal/rest listed before a gas must show an earlier ETA than that gas.
 * Gas ETAs stay bonus-hop only; this only reads them.
 */
function beforeFollowingGas(
  snapshot: Snapshot,
  key: string,
  now: Date,
  milesToEmpty: number | undefined,
  arrivalMs: number,
  anchorMs: number,
): Date {
  const gasKey = nextListedGasKey(snapshot, key);
  if (!gasKey) return new Date(arrivalMs);
  const gasEta = estimateGasEta(snapshot, gasKey, now, milesToEmpty);
  if (!gasEta || arrivalMs < gasEta.getTime()) return new Date(arrivalMs);
  const capMs = gasEta.getTime();
  const startMs = Math.min(anchorMs, capMs);
  return new Date(startMs + (capMs - startMs) / 2);
}

export function etaForRouteItem(
  snapshot: Snapshot,
  key: string,
  now: Date,
  milesToEmpty?: number,
): Date | null {
  const window = legWindow(snapshot, now);
  if (!window) return null;

  // Meal/rest ETA. Gas times come from estimateGasEta (bonus hop only) and
  // are never recomputed from meal/rest, so the two displays cannot recurse.
  // Halfway along the bonus hop, plus dwell of gases already listed before
  // it. A gas listed after this stop caps the result: the meal/rest is placed
  // halfway from the previous anchor to that gas, so it stays earlier.
  const item =
    unvisitedRouteItems(snapshot).find((entry) => entry.key === key) ??
    routeItemsOnLeg(snapshot).find((entry) => entry.key === key);
  if (item?.kind === "stop" && usesHalfwayBonusEta(item.stop.StopType)) {
    const { prev, next } = flankingBonuses(snapshot, key);
    if (prev && next) {
      const prevArrival = eta(snapshot, prev.BonusCode, now);
      const hop =
        hopBetween(snapshot.hops, prev.BonusCode, next.BonusCode) ??
        hopBetween(snapshot.remainingHops, prev.BonusCode, next.BonusCode);
      if (prevArrival && hop) {
        const gasesBefore = gasesBeforeOnHop(
          snapshot,
          key,
          prev.BonusCode,
          next.BonusCode,
        );
        const dwellMs =
          gasesBefore.reduce((sum, gas) => sum + gas.dwellMinutes, 0) *
          60 *
          1000;
        const prevDeparture =
          prevArrival.getTime() + (prev.LayoverMinutes || 0) * 60 * 1000;
        let anchorMs = prevDeparture + dwellMs;
        const lastGas = gasesBefore[gasesBefore.length - 1];
        if (lastGas) {
          const gasEta = estimateGasEta(
            snapshot,
            lastGas.key,
            now,
            milesToEmpty,
          );
          if (gasEta) {
            const floorMs = gasEta.getTime() + dwellMs;
            if (floorMs > anchorMs) anchorMs = floorMs;
          }
        }
        let arrivalMs =
          prevDeparture + (hop.travelTimeMinutes / 2) * 60 * 1000 + dwellMs;
        if (anchorMs > arrivalMs) arrivalMs = anchorMs;
        return beforeFollowingGas(
          snapshot,
          key,
          now,
          milesToEmpty,
          arrivalMs,
          anchorMs,
        );
      }
      const nextArrival = eta(snapshot, next.BonusCode, now);
      if (prevArrival && nextArrival) {
        const anchorMs =
          prevArrival.getTime() + (prev.LayoverMinutes || 0) * 60 * 1000;
        const arrivalMs = (prevArrival.getTime() + nextArrival.getTime()) / 2;
        return beforeFollowingGas(
          snapshot,
          key,
          now,
          milesToEmpty,
          arrivalMs,
          anchorMs,
        );
      }
    }
  }

  const route = routeItemDetail(snapshot, key);
  if (!route) return null;
  const refTime = new Date(window.referenceTime);
  return new Date(refTime.getTime() + route.runningTravelTimeMinutes * 60 * 1000);
}
