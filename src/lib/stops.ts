import {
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
  STOP_TYPES,
} from "./snapshot";
import { resolveEtaTimeZone } from "./timezone";

export { STOP_TYPES };
export type { OpsStop, StopType };

export const DEFAULT_GAS_MILES_TO_EMPTY = 250;
export const DEFAULT_GAS_DWELL_MINUTES = 10;
export const DEFAULT_MEAL_DWELL_MINUTES = 45;
export const DEFAULT_REST_DWELL_MINUTES = 360;
/** 12:00 pm local */
export const DEFAULT_MEAL_SCHEDULED_MINUTES = 12 * 60;
/** 10:30 pm local */
export const DEFAULT_REST_SCHEDULED_MINUTES = 22 * 60 + 30;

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

export function defaultDwellMinutes(type: StopType): number {
  switch (type) {
    case "gas":
      return DEFAULT_GAS_DWELL_MINUTES;
    case "meal":
      return DEFAULT_MEAL_DWELL_MINUTES;
    case "rest":
      return DEFAULT_REST_DWELL_MINUTES;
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

/** Coordinates for ETA zone: nearest earlier bonus with coords, else later. */
export function coordsForRouteItem(
  snapshot: Snapshot,
  item: RouteItem,
): { latitude: number | null; longitude: number | null } {
  if (item.kind === "bonus") {
    return { latitude: item.bonus.Latitude, longitude: item.bonus.Longitude };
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
    };

/**
 * Place gas stops every `milesToEmpty` along planned bonus→bonus hops.
 * Inserts after the start bonus and before the end bonus only.
 */
export function placeGasAlongBonuses(
  bonuses: Bonus[],
  hops: Hop[],
  milesToEmpty: number,
): PlannedNode[] {
  if (bonuses.length < 2 || milesToEmpty <= 0) {
    return bonuses.map((bonus) => ({ kind: "bonus", bonus }));
  }

  let totalMiles = 0;
  let nextAt = milesToEmpty;
  const insertions: { afterBonusIndex: number; count: number }[] = [];

  for (let i = 0; i < bonuses.length - 1; i++) {
    const hop = hopBetween(
      hops,
      bonuses[i].BonusCode,
      bonuses[i + 1].BonusCode,
    );
    const hopMiles = hop?.distanceMiles ?? 0;
    let count = 0;
    while (totalMiles + hopMiles >= nextAt - 1e-9) {
      count += 1;
      nextAt += milesToEmpty;
    }
    totalMiles += hopMiles;
    if (count > 0) insertions.push({ afterBonusIndex: i, count });
  }

  const rebuilt: PlannedNode[] = [];
  for (let i = 0; i < bonuses.length; i++) {
    rebuilt.push({ kind: "bonus", bonus: bonuses[i] });
    const found = insertions.find((entry) => entry.afterBonusIndex === i);
    if (found && i < bonuses.length - 1) {
      for (let g = 0; g < found.count; g++) {
        rebuilt.push({
          kind: "stop",
          stopType: "gas",
          dwellMinutes: DEFAULT_GAS_DWELL_MINUTES,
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
        StopId: nextTempStopId(),
        Leg: activeLeg,
        StopType: node.stopType,
        Ordinal: ordinal,
        DwellMinutes: node.dwellMinutes,
        Visited: false,
        ScheduledMinutes: node.scheduledMinutes,
      });
    }
    ordinal += 10;
  }
  return { stops, bonusOrdinals };
}

/**
 * Rebuild gas + meal + rest for the active leg from planned hops and the leg
 * window. Prior ops stops on the leg are replaced (recalculate is planning).
 *
 * Placement rules (also documented in the PR):
 * - Gas: every `milesToEmpty` along bonus→bonus hop miles; zero-distance nodes
 *   between the bonuses that bound that mile marker; never before start / after end.
 * - Meal/rest: one per local calendar day of the leg window at the default clock
 *   times; inserted after the last route node whose planned arrival (from leg
 *   start, hops + prior layovers/dwells) is at or before that instant; clamped
 *   after start and before end.
 * - Visit gives back planned dwell (visited stops leave remaining math), not
 *   wall-clock actual.
 */
export function recalculateOpsStops(
  snapshot: Snapshot,
  milesToEmpty: number = DEFAULT_GAS_MILES_TO_EMPTY,
): RecalculateStopsResult {
  const bonuses = includedOnLeg(snapshot);
  const miles = Math.max(1, Math.round(milesToEmpty));
  let nodes = placeGasAlongBonuses(bonuses, snapshot.hops, miles);

  const leg = activeLegRecord(snapshot);
  if (leg?.StartTime && leg.CheckpointTime && bonuses.length >= 2) {
    const startBonus = bonuses[0];
    const timeZone = resolveEtaTimeZone({
      latitude: startBonus.Latitude,
      longitude: startBonus.Longitude,
    });
    const referenceTime = new Date(leg.StartTime);
    const days = legLocalDays(leg.StartTime, leg.CheckpointTime, timeZone);
    for (const day of days) {
      const mealAt = localDayTimeToUtc(
        day,
        DEFAULT_MEAL_SCHEDULED_MINUTES,
        timeZone,
      );
      nodes = insertClockStop(
        nodes,
        snapshot.hops,
        referenceTime,
        mealAt,
        "meal",
        DEFAULT_MEAL_DWELL_MINUTES,
        DEFAULT_MEAL_SCHEDULED_MINUTES,
      );
      const restAt = localDayTimeToUtc(
        day,
        DEFAULT_REST_SCHEDULED_MINUTES,
        timeZone,
      );
      nodes = insertClockStop(
        nodes,
        snapshot.hops,
        referenceTime,
        restAt,
        "rest",
        DEFAULT_REST_DWELL_MINUTES,
        DEFAULT_REST_SCHEDULED_MINUTES,
      );
    }
  }

  return packNodes(nodes, snapshot.activeLeg);
}

/** Gas-only rebuild; keeps existing meal/rest stops and re-packs ordinals. */
export function recalculateGasStops(
  snapshot: Snapshot,
  milesToEmpty: number = DEFAULT_GAS_MILES_TO_EMPTY,
): RecalculateStopsResult {
  const bonuses = includedOnLeg(snapshot);
  const miles = Math.max(1, Math.round(milesToEmpty));
  const gasNodes = placeGasAlongBonuses(bonuses, snapshot.hops, miles);
  const kept = stopsOnLeg(snapshot).filter(
    (stop) => stop.StopType === "meal" || stop.StopType === "rest",
  );

  type MergeItem =
    | { kind: "bonus"; bonus: Bonus }
    | { kind: "gas" }
    | { kind: "kept"; stop: OpsStop };

  const withKept: MergeItem[] = gasNodes.map((node) =>
    node.kind === "bonus"
      ? { kind: "bonus", bonus: node.bonus }
      : { kind: "gas" },
  );

  for (const stop of [...kept].sort((a, b) => a.Ordinal - b.Ordinal)) {
    const priorBonuses = includedOnLeg(snapshot).filter(
      (bonus) => bonus.Ordinal < stop.Ordinal,
    );
    const anchor = priorBonuses[priorBonuses.length - 1];
    let insertAt = 0;
    if (anchor) {
      const idx = withKept.findIndex(
        (item) =>
          item.kind === "bonus" && item.bonus.BonusCode === anchor.BonusCode,
      );
      insertAt = idx >= 0 ? idx : 0;
    }
    const lastBonusIdx = (() => {
      for (let i = withKept.length - 1; i >= 0; i--) {
        if (withKept[i].kind === "bonus") return i;
      }
      return withKept.length - 1;
    })();
    insertAt = Math.max(0, Math.min(insertAt, lastBonusIdx - 1));
    withKept.splice(insertAt + 1, 0, { kind: "kept", stop });
  }

  const nodes: PlannedNode[] = withKept.map((item) => {
    if (item.kind === "bonus") return { kind: "bonus", bonus: item.bonus };
    if (item.kind === "gas") {
      return {
        kind: "stop",
        stopType: "gas",
        dwellMinutes: DEFAULT_GAS_DWELL_MINUTES,
        scheduledMinutes: null,
        visited: false,
      };
    }
    return {
      kind: "stop",
      stopType: item.stop.StopType,
      dwellMinutes: item.stop.DwellMinutes,
      scheduledMinutes: item.stop.ScheduledMinutes,
      visited: item.stop.Visited,
    };
  });

  // Preserve visited meal/rest StopIds when packing.
  const packed = packNodes(nodes, snapshot.activeLeg);
  let keptIndex = 0;
  const stops = packed.stops.map((stop) => {
    if (stop.StopType === "meal" || stop.StopType === "rest") {
      const previous = kept[keptIndex++];
      if (previous) {
        return {
          ...stop,
          StopId: previous.StopId,
          Visited: previous.Visited,
          DwellMinutes: previous.DwellMinutes,
          ScheduledMinutes: previous.ScheduledMinutes,
        };
      }
    }
    return stop;
  });
  return { stops, bonusOrdinals: packed.bonusOrdinals };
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
  return swapRouteItemOrdinals(snapshot, current, neighbor);
}

function swapRouteItemOrdinals(
  snapshot: Snapshot,
  a: RouteItem,
  b: RouteItem,
): Snapshot {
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

export function dwellMinutesOnUnvisitedStops(snapshot: Snapshot): number {
  return stopsOnLeg(snapshot)
    .filter((stop) => !stop.Visited)
    .reduce((sum, stop) => sum + stop.DwellMinutes, 0);
}

export function dwellMinutesOnAllStops(snapshot: Snapshot): number {
  return stopsOnLeg(snapshot).reduce(
    (sum, stop) => sum + stop.DwellMinutes,
    0,
  );
}
