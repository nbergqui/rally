import {
  CURRENT_LOCATION,
  type Bonus,
  type Hop,
  type OpsStop,
  type Snapshot,
  type StopType,
  activeLegRecord,
  applyStopOrdinal,
  hasCoordinates,
  includedOnLeg,
  setOrdinals,
  shiftActiveRouteOrdinals,
  STOP_TYPES,
  unvisitedIncluded,
} from "./snapshot";
import { resolveEtaTimeZone } from "./timezone";
import {
  DEFAULT_GAS_DWELL_MINUTES,
  DEFAULT_GAS_MILES_TO_EMPTY,
  DEFAULT_MEAL_DWELL_MINUTES,
  DEFAULT_MEAL_SCHEDULED_MINUTES,
  DEFAULT_REST_DWELL_MINUTES,
  DEFAULT_REST_SCHEDULED_MINUTES,
  rideSettingsOf,
  type RideSettings,
} from "./ride-settings";

export { STOP_TYPES };
export type { OpsStop, StopType };
export {
  DEFAULT_GAS_DWELL_MINUTES,
  DEFAULT_GAS_MILES_TO_EMPTY,
  DEFAULT_MEAL_DWELL_MINUTES,
  DEFAULT_MEAL_SCHEDULED_MINUTES,
  DEFAULT_REST_DWELL_MINUTES,
  DEFAULT_REST_SCHEDULED_MINUTES,
};

export type RouteItem =
  | { kind: "bonus"; key: string; ordinal: number; bonus: Bonus }
  | { kind: "stop"; key: string; ordinal: number; stop: OpsStop };

export function bonusKey(bonusCode: string): string {
  return `bonus:${bonusCode}`;
}

export function stopKey(stopId: number): string {
  return `stop:${stopId}`;
}

export function stopsOnLeg(snapshot: Snapshot): OpsStop[] {
  return snapshot.stops
    .filter((stop) => stop.Leg === snapshot.activeLeg)
    .sort((a, b) => a.Ordinal - b.Ordinal || a.StopId - b.StopId);
}

/** Included bonuses + ops stops for the active leg, ordinal order. */
export function routeItemsOnLeg(snapshot: Snapshot): RouteItem[] {
  const bonuses = includedOnLeg(snapshot).map(
    (bonus): RouteItem => ({
      kind: "bonus",
      key: bonusKey(bonus.BonusCode),
      ordinal: bonus.Ordinal,
      bonus,
    }),
  );
  const stops = stopsOnLeg(snapshot).map(
    (stop): RouteItem => ({
      kind: "stop",
      key: stopKey(stop.StopId),
      ordinal: stop.Ordinal,
      stop,
    }),
  );
  return [...bonuses, ...stops].sort(
    (a, b) =>
      a.ordinal - b.ordinal ||
      (a.kind === "bonus" ? 0 : 1) - (b.kind === "bonus" ? 0 : 1) ||
      a.key.localeCompare(b.key),
  );
}

export function unvisitedRouteItems(snapshot: Snapshot): RouteItem[] {
  return routeItemsOnLeg(snapshot).filter((item) =>
    item.kind === "bonus" ? !item.bonus.Visited : !item.stop.Visited,
  );
}

export function nextRouteItem(snapshot: Snapshot): RouteItem | null {
  return unvisitedRouteItems(snapshot)[0] ?? null;
}

/** Most recently visited Included item in route order (bonus or ops). */
export function lastVisitedRouteItem(snapshot: Snapshot): RouteItem | null {
  let last: RouteItem | null = null;
  for (const item of routeItemsOnLeg(snapshot)) {
    const visited =
      item.kind === "bonus" ? item.bonus.Visited : item.stop.Visited;
    if (visited) last = item;
  }
  return last;
}

/** In-order visit control: Visit on next unvisited, Return on last visited. */
export type VisitControl = "visit" | "return";

export function visitControlFor(
  snapshot: Snapshot,
  key: string,
): VisitControl | null {
  if (nextRouteItem(snapshot)?.key === key) return "visit";
  if (lastVisitedRouteItem(snapshot)?.key === key) return "return";
  return null;
}

/** True when this row shows Visit or Return. */
export function canToggleVisited(snapshot: Snapshot, key: string): boolean {
  return visitControlFor(snapshot, key) != null;
}

export function defaultDwellMinutes(
  type: StopType,
  settings: RideSettings = rideSettingsOf({}),
): number {
  switch (type) {
    case "gas":
      return settings.gasDwellMinutes;
    case "meal":
      return settings.mealDwellMinutes;
    case "rest":
      return settings.restDwellMinutes;
  }
}

export function stopTypeLabel(type: StopType): string {
  switch (type) {
    case "gas":
      return "Gas";
    case "meal":
      return "Meal";
    case "rest":
      return "Rest";
  }
}

export type MealPeriod = "Breakfast" | "Lunch" | "Dinner";
export type RestPeriod = "Early" | "Late";

function localMinutesInZone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 12);
  const minute = Number(
    parts.find((part) => part.type === "minute")?.value ?? 0,
  );
  const normalizedHour = hour === 24 ? 0 : hour;
  return normalizedHour * 60 + minute;
}

/**
 * Local-time meal window (minutes from midnight).
 * Breakfast 02:00–10:00, Lunch 10:00–16:00, Dinner 16:00–02:00 (wraps midnight).
 */
export function mealPeriodFromLocalMinutes(totalMinutes: number): MealPeriod {
  const m = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  if (m >= 2 * 60 && m < 10 * 60) return "Breakfast";
  if (m >= 10 * 60 && m < 16 * 60) return "Lunch";
  return "Dinner";
}

export function mealPeriodFromDate(date: Date, timeZone: string): MealPeriod {
  return mealPeriodFromLocalMinutes(localMinutesInZone(date, timeZone));
}

/**
 * Local-time rest window (minutes from midnight).
 * Early 10:00–22:00, Late 22:00–10:00 (10am cutover for the next label).
 */
export function restPeriodFromLocalMinutes(totalMinutes: number): RestPeriod {
  const m = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  if (m >= 10 * 60 && m < 22 * 60) return "Early";
  return "Late";
}

export function restPeriodFromDate(date: Date, timeZone: string): RestPeriod {
  return restPeriodFromLocalMinutes(localMinutesInZone(date, timeZone));
}

/** Meal/rest show a display ETA from the previous Included item. */
export function usesOpsDisplayEta(stopType: StopType): boolean {
  return stopType === "meal" || stopType === "rest";
}

/**
 * Title for an ops stop; meals/rests include time-of-day labels.
 * Period follows the display ETA when present (so Up/Down into another
 * window updates Breakfast/Lunch/Dinner or Early/Late). Scheduled minutes
 * are the fallback when there is no arrival clock. Titles are informational
 * only and never feed totals or cushion.
 */
export function opsStopTitle(
  stop: OpsStop,
  options: { arrival?: Date | null; timeZone?: string | null } = {},
): string {
  if (stop.StopType === "meal") {
    let period: MealPeriod = "Lunch";
    if (options.arrival && options.timeZone) {
      period = mealPeriodFromDate(options.arrival, options.timeZone);
    } else if (stop.ScheduledMinutes != null) {
      period = mealPeriodFromLocalMinutes(stop.ScheduledMinutes);
    }
    return `Meal - ${period}`;
  }
  if (stop.StopType === "rest") {
    let period: RestPeriod = "Late";
    if (options.arrival && options.timeZone) {
      period = restPeriodFromDate(options.arrival, options.timeZone);
    } else if (stop.ScheduledMinutes != null) {
      period = restPeriodFromLocalMinutes(stop.ScheduledMinutes);
    }
    return `Rest - ${period}`;
  }
  return stopTypeLabel(stop.StopType);
}

/** Nearest included bonuses before/after a route item (skips gas/rest). */
export function flankingBonuses(
  snapshot: Snapshot,
  itemKey: string,
): { prev: Bonus | null; next: Bonus | null } {
  const items = routeItemsOnLeg(snapshot);
  const index = items.findIndex((entry) => entry.key === itemKey);
  if (index < 0) return { prev: null, next: null };
  let prev: Bonus | null = null;
  let next: Bonus | null = null;
  for (let i = index - 1; i >= 0; i--) {
    const entry = items[i];
    if (entry.kind === "bonus") {
      prev = entry.bonus;
      break;
    }
  }
  for (let i = index + 1; i < items.length; i++) {
    const entry = items[i];
    if (entry.kind === "bonus") {
      next = entry.bonus;
      break;
    }
  }
  return { prev, next };
}

/** Geographic midpoint of two bonuses (for meal/rest ETA zone). */
export function midpointCoords(
  a: Bonus,
  b: Bonus,
): { latitude: number; longitude: number } | null {
  if (!hasCoordinates(a) || !hasCoordinates(b)) return null;
  return {
    latitude: (a.Latitude! + b.Latitude!) / 2,
    longitude: (a.Longitude! + b.Longitude!) / 2,
  };
}

/** Interpolate coords along the prev→next bonus hop at `fraction` (0–1). */
export function interpolateBonusCoords(
  a: Bonus,
  b: Bonus,
  fraction: number,
): { latitude: number; longitude: number } | null {
  if (!hasCoordinates(a) || !hasCoordinates(b)) return null;
  const t = Math.min(1, Math.max(0, fraction));
  return {
    latitude: a.Latitude! + (b.Latitude! - a.Latitude!) * t,
    longitude: a.Longitude! + (b.Longitude! - a.Longitude!) * t,
  };
}

export type GasHopPosition = {
  prev: Bonus;
  next: Bonus;
  hop: Hop;
  /** Miles from prev bonus toward next along the hop. */
  milesFromPrev: number;
  /** 0–1 share of the hop (for coords). */
  fraction: number;
};

/**
 * Planned miles-from-prev-bonus for each gas on each hop, matching
 * `placeGasAlongBonuses` mile markers (keyed `${from}->${to}`).
 */
export function plannedGasMilesByHop(
  bonuses: Bonus[],
  hops: Hop[],
  firstMilesToEmpty: number,
  subsequentMiles: number = DEFAULT_GAS_MILES_TO_EMPTY,
  remainingHops: Hop[] = [],
  unvisited: Bonus[] = bonuses.filter((bonus) => !bonus.Visited),
): Map<string, number[]> {
  const byHop = new Map<string, number[]>();
  if (bonuses.length < 2 || firstMilesToEmpty <= 0 || subsequentMiles <= 0) {
    return byHop;
  }

  const chain = unvisited.length > 0 ? unvisited : bonuses;
  const segments = gasSegmentsFromCurrent(
    bonuses,
    hops,
    remainingHops,
    chain,
  );
  const walk =
    segments.length > 0
      ? segments
      : bonuses.slice(0, -1).map((_, i) => ({
          afterBonusIndex: i,
          miles:
            hopBetween(hops, bonuses[i].BonusCode, bonuses[i + 1].BonusCode)
              ?.distanceMiles ?? 0,
        }));

  let totalMiles = 0;
  let gasIndex = 0;
  let nextAt = firstMilesToEmpty;

  for (const segment of walk) {
    if (segment.afterBonusIndex >= bonuses.length - 1) {
      totalMiles += segment.miles;
      continue;
    }
    const from = bonuses[segment.afterBonusIndex].BonusCode;
    const to = bonuses[segment.afterBonusIndex + 1].BonusCode;
    const key = `${from}->${to}`;
    while (totalMiles + segment.miles >= nextAt - 1e-9) {
      const milesFromPrev = Math.max(0, nextAt - totalMiles);
      const list = byHop.get(key) ?? [];
      list.push(milesFromPrev);
      byHop.set(key, list);
      gasIndex += 1;
      nextAt = firstMilesToEmpty + gasIndex * subsequentMiles;
    }
    totalMiles += segment.miles;
  }
  return byHop;
}

/**
 * Estimate where a gas stop sits on the flanking-bonus hop (display-only).
 * Prefers reconstructed placement miles; falls back to even spacing on the hop.
 */
export function gasHopPosition(
  snapshot: Snapshot,
  itemKey: string,
  milesToEmpty: number = rideSettingsOf(snapshot).gasMilesToEmpty,
): GasHopPosition | null {
  const { prev, next } = flankingBonuses(snapshot, itemKey);
  if (!prev || !next) return null;
  const hop =
    hopBetween(snapshot.hops, prev.BonusCode, next.BonusCode) ??
    hopBetween(snapshot.remainingHops, prev.BonusCode, next.BonusCode);
  if (!hop || hop.distanceMiles <= 0 || hop.travelTimeMinutes <= 0) {
    return null;
  }

  const items = routeItemsOnLeg(snapshot);
  const gasIndex = items.findIndex((entry) => entry.key === itemKey);
  if (gasIndex < 0) return null;

  const gasesOnHop: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    if (entry.kind !== "stop" || entry.stop.StopType !== "gas") continue;
    const flanks = flankingBonuses(snapshot, entry.key);
    if (
      flanks.prev?.BonusCode === prev.BonusCode &&
      flanks.next?.BonusCode === next.BonusCode
    ) {
      gasesOnHop.push(entry.key);
    }
  }
  const order = gasesOnHop.indexOf(itemKey);
  if (order < 0) return null;

  const planned = plannedGasMilesByHop(
    includedOnLeg(snapshot),
    snapshot.hops,
    Math.max(1, Math.round(milesToEmpty)),
    rideSettingsOf(snapshot).gasMilesToEmpty,
    snapshot.remainingHops,
    unvisitedIncluded(snapshot),
  );
  const hopKey = `${prev.BonusCode}->${next.BonusCode}`;
  const plannedMiles = planned.get(hopKey) ?? [];

  let milesFromPrev: number;
  if (plannedMiles.length === gasesOnHop.length) {
    milesFromPrev = plannedMiles[order];
  } else {
    // Moved / mismatched count: space evenly between the flanking bonuses.
    milesFromPrev =
      (hop.distanceMiles * (order + 1)) / (gasesOnHop.length + 1);
  }
  milesFromPrev = Math.min(hop.distanceMiles, Math.max(0, milesFromPrev));
  const fraction = milesFromPrev / hop.distanceMiles;
  return { prev, next, hop, milesFromPrev, fraction };
}

/** Coordinates for ETA zone: nearest earlier bonus with coords, else later. */
export function coordsForRouteItem(
  snapshot: Snapshot,
  item: RouteItem,
  milesToEmpty: number = rideSettingsOf(snapshot).gasMilesToEmpty,
): { latitude: number | null; longitude: number | null } {
  if (item.kind === "bonus") {
    return { latitude: item.bonus.Latitude, longitude: item.bonus.Longitude };
  }
  if (item.stop.StopType === "gas") {
    const pos = gasHopPosition(snapshot, item.key, milesToEmpty);
    if (pos) {
      const coords = interpolateBonusCoords(pos.prev, pos.next, pos.fraction);
      if (coords) return coords;
    }
  }
  if (usesOpsDisplayEta(item.stop.StopType)) {
    const { prev, next } = flankingBonuses(snapshot, item.key);
    if (prev && next) {
      const mid = midpointCoords(prev, next);
      if (mid) return mid;
    }
  }
  const items = routeItemsOnLeg(snapshot);
  const index = items.findIndex((entry) => entry.key === item.key);
  for (let i = index - 1; i >= 0; i--) {
    const entry = items[i];
    if (entry.kind === "bonus" && hasCoordinates(entry.bonus)) {
      return {
        latitude: entry.bonus.Latitude,
        longitude: entry.bonus.Longitude,
      };
    }
  }
  for (let i = index + 1; i < items.length; i++) {
    const entry = items[i];
    if (entry.kind === "bonus" && hasCoordinates(entry.bonus)) {
      return {
        latitude: entry.bonus.Latitude,
        longitude: entry.bonus.Longitude,
      };
    }
  }
  return { latitude: null, longitude: null };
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

/**
 * Wall-clock YYYY-MM-DD strings for each local calendar day from leg start
 * through checkpoint (inclusive), in `timeZone`.
 */
export function legLocalDays(
  startIso: string,
  checkpointIso: string,
  timeZone: string,
): string[] {
  const start = new Date(startIso);
  const checkpoint = new Date(checkpointIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(checkpoint.getTime())) {
    return [];
  }
  if (checkpoint.getTime() < start.getTime()) return [];

  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const startDay = fmt.format(start);
  const endDay = fmt.format(checkpoint);
  const days: string[] = [];
  // Walk UTC noon anchors so DST does not skip a calendar day.
  let cursor = new Date(`${startDay}T12:00:00.000Z`);
  const last = new Date(`${endDay}T12:00:00.000Z`);
  while (cursor.getTime() <= last.getTime()) {
    days.push(fmt.format(cursor));
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
  }
  return days;
}

/**
 * Instant for `day` (YYYY-MM-DD) at `scheduledMinutes` past local midnight
 * in `timeZone`.
 */
export function localDayTimeToUtc(
  day: string,
  scheduledMinutes: number,
  timeZone: string,
): Date {
  const hours = Math.floor(scheduledMinutes / 60);
  const minutes = scheduledMinutes % 60;
  const guess = new Date(
    `${day}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00.000Z`,
  );
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(guess);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  const asLocal = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour"),
    read("minute"),
    read("second"),
  );
  const desired = Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
    hours,
    minutes,
    0,
  );
  return new Date(guess.getTime() + (desired - asLocal));
}

type PlannedNode =
  | { kind: "bonus"; bonus: Bonus }
  | {
      kind: "stop";
      stopType: StopType;
      dwellMinutes: number;
      scheduledMinutes: number | null;
      visited: boolean;
      /** Keep DB id when recalculate preserves an existing meal/rest. */
      stopId?: number;
    };

/**
 * Mile segments from the rider's current location along the remaining route:
 * GPS→first unvisited (when present), then unvisited bonus→bonus hops.
 * Each segment records which included-bonus index the gas should sit after.
 */
export function gasSegmentsFromCurrent(
  bonuses: Bonus[],
  hops: Hop[],
  remainingHops: Hop[],
  unvisited: Bonus[],
): { afterBonusIndex: number; miles: number }[] {
  if (bonuses.length < 2 || unvisited.length === 0) return [];

  const segments: { afterBonusIndex: number; miles: number }[] = [];
  const first = unvisited[0];
  const firstIdx = bonuses.findIndex(
    (bonus) => bonus.BonusCode === first.BonusCode,
  );
  if (firstIdx < 0) return [];

  const gpsHop = remainingHops.find(
    (hop) =>
      hop.fromBonusCode === CURRENT_LOCATION &&
      hop.toBonusCode === first.BonusCode,
  );
  if (gpsHop && gpsHop.distanceMiles > 0) {
    // Never before start: clamp approach-to-start onto "after start".
    const after = firstIdx > 0 ? firstIdx - 1 : 0;
    segments.push({ afterBonusIndex: after, miles: gpsHop.distanceMiles });
  }

  for (let i = 0; i < unvisited.length - 1; i++) {
    const hop =
      hopBetween(hops, unvisited[i].BonusCode, unvisited[i + 1].BonusCode) ??
      hopBetween(
        remainingHops,
        unvisited[i].BonusCode,
        unvisited[i + 1].BonusCode,
      );
    const afterIdx = bonuses.findIndex(
      (bonus) => bonus.BonusCode === unvisited[i].BonusCode,
    );
    if (afterIdx < 0 || afterIdx >= bonuses.length - 1) continue;
    segments.push({
      afterBonusIndex: afterIdx,
      miles: hop?.distanceMiles ?? 0,
    });
  }
  return segments;
}

/**
 * Place gas stops along the remaining route from the rider's current location.
 * The next gas uses `firstMilesToEmpty`; every later gas uses `subsequentMiles`
 * (default 250). Inserts after the start bonus and before the end bonus only.
 */
export function placeGasAlongBonuses(
  bonuses: Bonus[],
  hops: Hop[],
  firstMilesToEmpty: number,
  subsequentMiles: number = DEFAULT_GAS_MILES_TO_EMPTY,
  remainingHops: Hop[] = [],
  unvisited: Bonus[] = bonuses.filter((bonus) => !bonus.Visited),
  gasDwellMinutes: number = DEFAULT_GAS_DWELL_MINUTES,
): PlannedNode[] {
  const asBonusesOnly = () =>
    bonuses.map((bonus): PlannedNode => ({ kind: "bonus", bonus }));

  if (bonuses.length < 2 || firstMilesToEmpty <= 0 || subsequentMiles <= 0) {
    return asBonusesOnly();
  }

  const chain =
    unvisited.length > 0
      ? unvisited
      : bonuses;
  const segments = gasSegmentsFromCurrent(
    bonuses,
    hops,
    remainingHops,
    chain,
  );

  // No remaining-path segments (e.g. empty hops): fall back to full planned chain.
  const walk =
    segments.length > 0
      ? segments
      : bonuses.slice(0, -1).map((_, i) => ({
          afterBonusIndex: i,
          miles:
            hopBetween(hops, bonuses[i].BonusCode, bonuses[i + 1].BonusCode)
              ?.distanceMiles ?? 0,
        }));

  let totalMiles = 0;
  let gasIndex = 0;
  let nextAt = firstMilesToEmpty;
  const insertions = new Map<number, number>();

  for (const segment of walk) {
    let count = 0;
    while (totalMiles + segment.miles >= nextAt - 1e-9) {
      count += 1;
      gasIndex += 1;
      nextAt = firstMilesToEmpty + gasIndex * subsequentMiles;
    }
    totalMiles += segment.miles;
    if (count > 0 && segment.afterBonusIndex < bonuses.length - 1) {
      insertions.set(
        segment.afterBonusIndex,
        (insertions.get(segment.afterBonusIndex) ?? 0) + count,
      );
    }
  }

  const rebuilt: PlannedNode[] = [];
  for (let i = 0; i < bonuses.length; i++) {
    rebuilt.push({ kind: "bonus", bonus: bonuses[i] });
    const count = insertions.get(i) ?? 0;
    if (count > 0 && i < bonuses.length - 1) {
      for (let g = 0; g < count; g++) {
        rebuilt.push({
          kind: "stop",
          stopType: "gas",
          dwellMinutes: gasDwellMinutes,
          scheduledMinutes: null,
          visited: false,
        });
      }
    }
  }
  return rebuilt;
}

function runningMinutesAtNodes(nodes: PlannedNode[], hops: Hop[]): number[] {
  const minutes: number[] = [];
  let running = 0;
  let lastBonusCode: string | null = null;
  for (const node of nodes) {
    if (node.kind === "bonus") {
      if (lastBonusCode != null) {
        const hop = hopBetween(hops, lastBonusCode, node.bonus.BonusCode);
        if (hop) running += hop.travelTimeMinutes;
      }
      minutes.push(running);
      running += node.bonus.LayoverMinutes;
      lastBonusCode = node.bonus.BonusCode;
    } else {
      // Zero-distance placeholder: arrives at current running time.
      minutes.push(running);
      running += node.dwellMinutes;
    }
  }
  return minutes;
}

/**
 * Insert meal/rest after the last node whose planned arrival is ≤ target,
 * clamped after start bonus and before end bonus.
 */
export function insertClockStop(
  nodes: PlannedNode[],
  hops: Hop[],
  referenceTime: Date,
  target: Date,
  stopType: "meal" | "rest",
  dwellMinutes: number,
  scheduledMinutes: number,
): PlannedNode[] {
  if (nodes.length < 2) return nodes;
  const arrivals = runningMinutesAtNodes(nodes, hops);
  const targetOffset =
    (target.getTime() - referenceTime.getTime()) / (60 * 1000);

  let insertAfter = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (arrivals[i] <= targetOffset) insertAfter = i;
  }
  insertAfter = Math.max(0, Math.min(insertAfter, nodes.length - 2));

  const next = nodes.slice();
  next.splice(insertAfter + 1, 0, {
    kind: "stop",
    stopType,
    dwellMinutes,
    scheduledMinutes,
    visited: false,
  });
  return next;
}

export type RecalculateStopsResult = {
  stops: OpsStop[];
  bonusOrdinals: { BonusCode: string; Ordinal: number }[];
};

let tempStopId = -1;

function nextTempStopId(): number {
  return tempStopId--;
}

export function resetTempStopIdsForTests(): void {
  tempStopId = -1;
}

function packNodes(
  nodes: PlannedNode[],
  activeLeg: number,
): RecalculateStopsResult {
  const bonusOrdinals: { BonusCode: string; Ordinal: number }[] = [];
  const stops: OpsStop[] = [];
  let ordinal = 10;
  for (const node of nodes) {
    if (node.kind === "bonus") {
      bonusOrdinals.push({
        BonusCode: node.bonus.BonusCode,
        Ordinal: ordinal,
      });
    } else {
      stops.push({
        StopId: node.stopId ?? nextTempStopId(),
        Leg: activeLeg,
        StopType: node.stopType,
        Ordinal: ordinal,
        DwellMinutes: node.dwellMinutes,
        Visited: node.visited,
        ScheduledMinutes: node.scheduledMinutes,
      });
    }
    ordinal += 10;
  }
  return { stops, bonusOrdinals };
}

/** New gas stops that sit after each bonus in a placeGasAlongBonuses result. */
function gasesAfterBonusCode(
  gasNodes: PlannedNode[],
): Map<string, PlannedNode[]> {
  const map = new Map<string, PlannedNode[]>();
  let current: string | null = null;
  for (const node of gasNodes) {
    if (node.kind === "bonus") {
      current = node.bonus.BonusCode;
      if (!map.has(current)) map.set(current, []);
    } else if (current) {
      map.get(current)!.push(node);
    }
  }
  return map;
}

/**
 * Rebuild gas onto the current bonus + meal/rest order. Existing meal/rest
 * stay where they are relative to bonuses; only gas nodes are replaced.
 */
function rebuildGasPreservingClockStopsWithMiles(
  snapshot: Snapshot,
  milesToEmpty: number,
): PlannedNode[] {
  const bonuses = includedOnLeg(snapshot);
  const miles = Math.max(1, Math.round(milesToEmpty));
  const settings = rideSettingsOf(snapshot);
  const gasNodes = placeGasAlongBonuses(
    bonuses,
    snapshot.hops,
    miles,
    settings.gasMilesToEmpty,
    snapshot.remainingHops,
    unvisitedIncluded(snapshot),
    settings.gasDwellMinutes,
  );
  const gasesAfter = gasesAfterBonusCode(gasNodes);
  const preserved = routeItemsOnLeg(snapshot).filter(
    (item) =>
      item.kind === "bonus" ||
      (item.kind === "stop" && item.stop.StopType !== "gas"),
  );

  const nodes: PlannedNode[] = [];
  for (const item of preserved) {
    if (item.kind === "bonus") {
      nodes.push({ kind: "bonus", bonus: item.bonus });
      for (const gas of gasesAfter.get(item.bonus.BonusCode) ?? []) {
        nodes.push(gas);
      }
      gasesAfter.set(item.bonus.BonusCode, []);
    } else {
      nodes.push({
        kind: "stop",
        stopType: item.stop.StopType,
        dwellMinutes: item.stop.DwellMinutes,
        scheduledMinutes: item.stop.ScheduledMinutes,
        visited: item.stop.Visited,
        stopId: item.stop.StopId,
      });
    }
  }

  // Bonuses present in the gas plan but missing from preserved (shouldn't
  // happen for included bonuses) still need any trailing gases dropped.
  return nodes;
}

/**
 * Seed meal/rest for each local calendar day of the leg window.
 * Only runs when the ride has no meal and no rest stops yet — if any exist,
 * recalculate leaves them alone (no adds, no edits).
 */
function seedMealAndRestWhenNoneExist(
  nodes: PlannedNode[],
  snapshot: Snapshot,
): PlannedNode[] {
  const hasMealOrRest = nodes.some(
    (node) =>
      node.kind === "stop" &&
      (node.stopType === "meal" || node.stopType === "rest"),
  );
  if (hasMealOrRest) return nodes;

  const bonuses = includedOnLeg(snapshot);
  const leg = activeLegRecord(snapshot);
  if (!leg?.StartTime || !leg.CheckpointTime || bonuses.length < 2) {
    return nodes;
  }

  const startBonus = bonuses[0];
  const timeZone = resolveEtaTimeZone({
    latitude: startBonus.Latitude,
    longitude: startBonus.Longitude,
  });
  const referenceTime = new Date(leg.StartTime);
  const days = legLocalDays(leg.StartTime, leg.CheckpointTime, timeZone);

  const settings = rideSettingsOf(snapshot);
  let next = nodes;
  for (const day of days) {
    const mealAt = localDayTimeToUtc(
      day,
      settings.mealScheduledMinutes,
      timeZone,
    );
    next = insertClockStop(
      next,
      snapshot.hops,
      referenceTime,
      mealAt,
      "meal",
      settings.mealDwellMinutes,
      settings.mealScheduledMinutes,
    );
  }
  for (const day of days) {
    const restAt = localDayTimeToUtc(
      day,
      settings.restScheduledMinutes,
      timeZone,
    );
    next = insertClockStop(
      next,
      snapshot.hops,
      referenceTime,
      restAt,
      "rest",
      settings.restDwellMinutes,
      settings.restScheduledMinutes,
    );
  }
  return next;
}

/**
 * Recalculate all (UI button): always rebuild gas; preserve existing meal/rest
 * as-is. Seed meal/rest only when the ride has none of either.
 */
export function recalculateOpsStops(
  snapshot: Snapshot,
  milesToEmpty: number = rideSettingsOf(snapshot).gasMilesToEmpty,
): RecalculateStopsResult {
  let nodes = rebuildGasPreservingClockStopsWithMiles(snapshot, milesToEmpty);
  nodes = seedMealAndRestWhenNoneExist(nodes, snapshot);
  return packNodes(nodes, snapshot.activeLeg);
}

/** Gas-only rebuild; keeps existing meal/rest and does not add missing ones. */
export function recalculateGasStops(
  snapshot: Snapshot,
  milesToEmpty: number = rideSettingsOf(snapshot).gasMilesToEmpty,
): RecalculateStopsResult {
  const nodes = rebuildGasPreservingClockStopsWithMiles(snapshot, milesToEmpty);
  return packNodes(nodes, snapshot.activeLeg);
}

export function canMoveRouteItem(
  snapshot: Snapshot,
  key: string,
  direction: "up" | "down",
): boolean {
  const items = routeItemsOnLeg(snapshot);
  const index = items.findIndex((item) => item.key === key);
  if (index < 0) return false;
  return direction === "up" ? index > 0 : index < items.length - 1;
}

/** Swap ordinals with the neighboring route item (bonus or ops stop). */
export function moveRouteItem(
  snapshot: Snapshot,
  key: string,
  direction: "up" | "down",
): Snapshot {
  if (!canMoveRouteItem(snapshot, key, direction)) return snapshot;
  const items = routeItemsOnLeg(snapshot);
  const index = items.findIndex((item) => item.key === key);
  const neighbor = items[direction === "up" ? index - 1 : index + 1];
  const current = items[index];
  return swapRouteItemOrdinals(snapshot, current, neighbor, direction);
}

function routeItemOrdinal(item: RouteItem): number {
  return item.kind === "bonus" ? item.bonus.Ordinal : item.stop.Ordinal;
}

function setRouteItemOrdinal(
  snapshot: Snapshot,
  item: RouteItem,
  ordinal: number,
): Snapshot {
  if (item.kind === "bonus") {
    return setOrdinals(snapshot, [
      { BonusCode: item.bonus.BonusCode, Ordinal: ordinal },
    ]);
  }
  return applyStopOrdinal(snapshot, item.stop.StopId, ordinal);
}

function exceptRouteItem(item: RouteItem): {
  bonusCode?: string;
  stopId?: number;
} {
  return item.kind === "bonus"
    ? { bonusCode: item.bonus.BonusCode }
    : { stopId: item.stop.StopId };
}

function swapRouteItemOrdinals(
  snapshot: Snapshot,
  a: RouteItem,
  b: RouteItem,
  direction: "up" | "down",
): Snapshot {
  const ordinalA = routeItemOrdinal(a);
  const ordinalB = routeItemOrdinal(b);
  if (ordinalA !== ordinalB) {
    let next = snapshot;
    if (a.kind === "bonus" && b.kind === "bonus") {
      return setOrdinals(next, [
        { BonusCode: a.bonus.BonusCode, Ordinal: b.bonus.Ordinal },
        { BonusCode: b.bonus.BonusCode, Ordinal: a.bonus.Ordinal },
      ]);
    }
    if (a.kind === "stop" && b.kind === "stop") {
      next = applyStopOrdinal(next, a.stop.StopId, b.stop.Ordinal);
      next = applyStopOrdinal(next, b.stop.StopId, a.stop.Ordinal);
      return next;
    }
    const bonusItem = a.kind === "bonus" ? a : b;
    const stopItem = a.kind === "stop" ? a : b;
    if (bonusItem.kind !== "bonus" || stopItem.kind !== "stop") return snapshot;
    const bonusOrdinal = bonusItem.bonus.Ordinal;
    const stopOrdinal = stopItem.stop.Ordinal;
    next = setOrdinals(next, [
      { BonusCode: bonusItem.bonus.BonusCode, Ordinal: stopOrdinal },
    ]);
    next = applyStopOrdinal(next, stopItem.stop.StopId, bonusOrdinal);
    return next;
  }

  // Equal ordinals: bonuses sort before stops, so a plain swap is a no-op.
  // Nudge the moved item one step past the neighbor and open a gap if needed.
  if (direction === "down") {
    const target = ordinalB + 1;
    const shifted = shiftActiveRouteOrdinals(
      snapshot,
      (ordinal) => ordinal >= target,
      1,
      exceptRouteItem(a),
    );
    return setRouteItemOrdinal(shifted, a, target);
  }
  const target = ordinalB - 1;
  const shifted = shiftActiveRouteOrdinals(
    snapshot,
    (ordinal) => ordinal <= target,
    -1,
    exceptRouteItem(a),
  );
  return setRouteItemOrdinal(shifted, a, target);
}

export function dwellMinutesOnUnvisitedStops(snapshot: Snapshot): number {
  return stopsOnLeg(snapshot)
    .filter((stop) => !stop.Visited)
    .reduce((sum, stop) => sum + Math.max(0, stop.DwellMinutes || 0), 0);
}

export function dwellMinutesOnAllStops(snapshot: Snapshot): number {
  return stopsOnLeg(snapshot).reduce(
    (sum, stop) => sum + Math.max(0, stop.DwellMinutes || 0),
    0,
  );
}
