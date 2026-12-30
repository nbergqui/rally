import { z } from "zod";
import {
  rideSettingsOf,
  rideSettingsSchema,
  type RideSettings,
} from "./ride-settings";

export const CURRENT_LOCATION = "CURRENT_LOCATION";
export type { RideSettings };

export const STOP_TYPES = ["gas", "meal", "rest"] as const;

export const bonusSchema = z.object({
  BonusID: z.number().int(),
  BonusCode: z.string().min(1),
  BonusName: z.string(),
  Points: z.number().int(),
  Latitude: z.number().nullable(),
  Longitude: z.number().nullable(),
  AvailableHours: z.string().nullable(),
  Description: z.string().nullable(),
  Leg: z.number().int(),
  Ordinal: z.number().int(),
  Include: z.boolean(),
  Visited: z.boolean(),
  LayoverMinutes: z.number().int().min(0),
});

export const stopSchema = z.object({
  StopId: z.number().int(),
  Leg: z.number().int(),
  StopType: z.enum(STOP_TYPES),
  Ordinal: z.number().int(),
  DwellMinutes: z.number().int().min(0),
  Visited: z.boolean(),
  ScheduledMinutes: z.number().int().min(0).max(24 * 60 - 1).nullable(),
});

export const legSchema = z.object({
  LegId: z.number().int(),
  Leg: z.number().int(),
  StartTime: z.string().min(1).nullable(),
  CheckpointTime: z.string().min(1).nullable(),
});

export const hopSchema = z.object({
  fromBonusCode: z.string().min(1),
  toBonusCode: z.string().min(1),
  distanceMiles: z.number(),
  travelTimeMinutes: z.number(),
});

export const positionSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
});

export const snapshotSchema = z.object({
  bonuses: z.array(bonusSchema),
  stops: z.array(stopSchema),
  legs: z.array(legSchema),
  activeLeg: z.number().int(),
  hops: z.array(hopSchema),
  position: positionSchema.nullable(),
  remainingHops: z.array(hopSchema),
  /** Shared ride defaults. Optional so older offline snapshots still load. */
  settings: rideSettingsSchema.optional(),
});

export const hopRequestSchema = z.object({
  fromBonusCode: z.string().min(1),
  toBonusCode: z.string().min(1),
  startLatitude: z.number(),
  startLongitude: z.number(),
  endLatitude: z.number(),
  endLongitude: z.number(),
});

export type Bonus = z.infer<typeof bonusSchema>;
export type OpsStop = z.infer<typeof stopSchema>;
export type StopType = (typeof STOP_TYPES)[number];
export type Leg = z.infer<typeof legSchema>;
export type Hop = z.infer<typeof hopSchema>;
export type Position = z.infer<typeof positionSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type HopRequest = z.infer<typeof hopRequestSchema>;

function parseSnapshot(snapshot: Snapshot): Snapshot {
  return snapshotSchema.parse(snapshot);
}

export function orderedLegs(snapshot: Snapshot): Leg[] {
  return [...snapshot.legs].sort((a, b) => a.Leg - b.Leg);
}

/** Look up by leg number so gaps (3, 4, 103) work. */
export function activeLegRecord(snapshot: Snapshot): Leg | null {
  return (
    orderedLegs(snapshot).find((leg) => leg.Leg === snapshot.activeLeg) ?? null
  );
}

function validInstant(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Default active leg: window that contains now, else nearest upcoming start,
 * else the highest leg number. Missing or invalid times are skipped for the
 * first two rules so odd scratch legs still resolve.
 */
export function chooseDefaultActiveLeg(legs: Leg[], now: Date): number | null {
  const sorted = [...legs].sort((a, b) => a.Leg - b.Leg);
  if (sorted.length === 0) return null;

  const nowMs = now.getTime();
  const timed = sorted.map((leg) => ({
    leg,
    start: validInstant(leg.StartTime),
    checkpoint: validInstant(leg.CheckpointTime),
  }));

  const current = timed
    .filter(
      ({ start, checkpoint }) =>
        start != null &&
        checkpoint != null &&
        start.getTime() <= nowMs &&
        nowMs <= checkpoint.getTime(),
    )
    .sort((a, b) => b.leg.Leg - a.leg.Leg);
  if (current[0]) return current[0].leg.Leg;

  const upcoming = timed
    .filter(({ start }) => start != null && start.getTime() > nowMs)
    .sort(
      (a, b) =>
        (a.start as Date).getTime() - (b.start as Date).getTime() ||
        a.leg.Leg - b.leg.Leg,
    );
  if (upcoming[0]) return upcoming[0].leg.Leg;

  return sorted[sorted.length - 1].Leg;
}

export function setActiveLeg(snapshot: Snapshot, activeLeg: number): Snapshot {
  if (!snapshot.legs.some((leg) => leg.Leg === activeLeg)) return snapshot;
  if (snapshot.activeLeg === activeLeg) return snapshot;
  return parseSnapshot({
    ...snapshot,
    activeLeg,
    hops: [],
    remainingHops: [],
  });
}

function replaceStop(
  snapshot: Snapshot,
  stopId: number,
  update: (stop: OpsStop) => OpsStop,
): Snapshot {
  const index = snapshot.stops.findIndex((stop) => stop.StopId === stopId);
  if (index === -1) {
    throw new Error(`Stop not found: ${stopId}`);
  }
  const stops = snapshot.stops.slice();
  stops[index] = update(stops[index]);
  return parseSnapshot({ ...snapshot, stops });
}

/**
 * Included route order keys (bonuses + ops), matching stops.routeItemsOnLeg.
 * Kept here so visit setters can enforce in-order without a stops import cycle.
 */
function includedRouteVisitKeys(snapshot: Snapshot): {
  key: string;
  visited: boolean;
}[] {
  const bonuses = includedOnLeg(snapshot).map((bonus) => ({
    key: `bonus:${bonus.BonusCode}`,
    ordinal: bonus.Ordinal,
    kindRank: 0,
    visited: bonus.Visited,
  }));
  const stops = snapshot.stops
    .filter((stop) => stop.Leg === snapshot.activeLeg)
    .map((stop) => ({
      key: `stop:${stop.StopId}`,
      ordinal: stop.Ordinal,
      kindRank: 1,
      visited: stop.Visited,
    }));
  return [...bonuses, ...stops]
    .sort(
      (a, b) =>
        a.ordinal - b.ordinal ||
        a.kindRank - b.kindRank ||
        a.key.localeCompare(b.key),
    )
    .map(({ key, visited }) => ({ key, visited }));
}

function nextVisitableKey(snapshot: Snapshot): string | null {
  return (
    includedRouteVisitKeys(snapshot).find((entry) => !entry.visited)?.key ??
    null
  );
}

function lastVisitedKey(snapshot: Snapshot): string | null {
  let last: string | null = null;
  for (const entry of includedRouteVisitKeys(snapshot)) {
    if (entry.visited) last = entry.key;
  }
  return last;
}

/** In-order only: mark visited solely when this stop is the next unvisited. */
export function setStopVisited(
  snapshot: Snapshot,
  stopId: number,
  visited: boolean,
): Snapshot {
  const key = `stop:${stopId}`;
  if (visited) {
    if (nextVisitableKey(snapshot) !== key) return snapshot;
  } else if (lastVisitedKey(snapshot) !== key) {
    return snapshot;
  }
  return replaceStop(snapshot, stopId, (stop) => ({ ...stop, Visited: visited }));
}

export function setStopDwell(
  snapshot: Snapshot,
  stopId: number,
  dwellMinutes: number,
): Snapshot {
  const minutes = Math.max(0, Math.round(dwellMinutes));
  return replaceStop(snapshot, stopId, (stop) => ({
    ...stop,
    DwellMinutes: minutes,
  }));
}

export function setStopScheduled(
  snapshot: Snapshot,
  stopId: number,
  scheduledMinutes: number,
): Snapshot {
  const minutes = Math.min(24 * 60 - 1, Math.max(0, Math.round(scheduledMinutes)));
  return replaceStop(snapshot, stopId, (stop) => ({
    ...stop,
    ScheduledMinutes: minutes,
  }));
}

export function removeStop(snapshot: Snapshot, stopId: number): Snapshot {
  return parseSnapshot({
    ...snapshot,
    stops: snapshot.stops.filter((stop) => stop.StopId !== stopId),
  });
}

/** Temporary client id for a stop that has not been saved yet. */
export function nextTempStopId(snapshot: Snapshot): number {
  let min = 0;
  for (const stop of snapshot.stops) {
    if (stop.StopId < min) min = stop.StopId;
  }
  return min - 1;
}

/**
 * Append a meal or rest stop after the last included item on the active leg
 * (end of Upcoming when visit stays in order). Dwell and scheduled time come
 * from the current ride settings. Gas stops are not added here.
 */
export function addClockStop(
  snapshot: Snapshot,
  stopType: "meal" | "rest",
  stopId: number,
): Snapshot {
  const settings = rideSettingsOf(snapshot);
  const ordinals = includedRouteOrdinals(snapshot);
  const ordinal = ordinals.length > 0 ? Math.max(...ordinals) + 1 : 10;
  const stop: OpsStop = {
    StopId: stopId,
    Leg: snapshot.activeLeg,
    StopType: stopType,
    Ordinal: ordinal,
    DwellMinutes:
      stopType === "meal" ? settings.mealDwellMinutes : settings.restDwellMinutes,
    Visited: false,
    ScheduledMinutes:
      stopType === "meal"
        ? settings.mealScheduledMinutes
        : settings.restScheduledMinutes,
  };
  return parseSnapshot({
    ...snapshot,
    stops: [...snapshot.stops, stop],
  });
}

/** Replace a temporary stop id with the row returned from persist. */
export function replaceCreatedStop(
  snapshot: Snapshot,
  tempStopId: number,
  saved: OpsStop,
): Snapshot {
  if (!snapshot.stops.some((stop) => stop.StopId === tempStopId)) {
    return snapshot;
  }
  return parseSnapshot({
    ...snapshot,
    stops: snapshot.stops.map((stop) =>
      stop.StopId === tempStopId ? saved : stop,
    ),
  });
}

export function replaceStopsForActiveLeg(
  snapshot: Snapshot,
  stops: OpsStop[],
  bonusOrdinals: { BonusCode: string; Ordinal: number }[],
): Snapshot {
  const otherLegs = snapshot.stops.filter(
    (stop) => stop.Leg !== snapshot.activeLeg,
  );
  let next = parseSnapshot({
    ...snapshot,
    stops: [...otherLegs, ...stops],
  });
  if (bonusOrdinals.length > 0) {
    next = setOrdinals(next, bonusOrdinals);
  }
  return next;
}

/** Used by route-item move helpers in stops.ts */
export function applyStopOrdinal(
  snapshot: Snapshot,
  stopId: number,
  ordinal: number,
): Snapshot {
  return replaceStop(snapshot, stopId, (stop) => ({ ...stop, Ordinal: ordinal }));
}

export function includedOnLeg(snapshot: Snapshot): Bonus[] {
  return snapshot.bonuses
    .filter((bonus) => bonus.Leg === snapshot.activeLeg && bonus.Include)
    .sort(
      (a, b) =>
        a.Ordinal - b.Ordinal || a.BonusCode.localeCompare(b.BonusCode),
    );
}

export function availableOnLeg(snapshot: Snapshot): Bonus[] {
  return snapshot.bonuses
    .filter((bonus) => bonus.Leg === snapshot.activeLeg && !bonus.Include)
    .sort((a, b) => a.BonusCode.localeCompare(b.BonusCode));
}

export function unvisitedIncluded(snapshot: Snapshot): Bonus[] {
  return includedOnLeg(snapshot).filter((bonus) => !bonus.Visited);
}

export function hasCoordinates(bonus: Bonus): boolean {
  return (
    bonus.Latitude != null &&
    bonus.Longitude != null &&
    !Number.isNaN(bonus.Latitude) &&
    !Number.isNaN(bonus.Longitude) &&
    bonus.Latitude !== 0 &&
    bonus.Longitude !== 0
  );
}

function replaceBonus(
  snapshot: Snapshot,
  bonusCode: string,
  update: (bonus: Bonus) => Bonus,
): Snapshot {
  const index = snapshot.bonuses.findIndex(
    (bonus) => bonus.BonusCode === bonusCode,
  );
  if (index === -1) {
    throw new Error(`Bonus not found: ${bonusCode}`);
  }
  const bonuses = snapshot.bonuses.slice();
  bonuses[index] = update(bonuses[index]);
  return parseSnapshot({ ...snapshot, bonuses });
}

/** True when now is at or after the active leg's start time. */
export function legHasStarted(snapshot: Snapshot, now: Date): boolean {
  const start = validInstant(activeLegRecord(snapshot)?.StartTime ?? null);
  return start != null && now.getTime() >= start.getTime();
}

function includedRouteOrdinals(snapshot: Snapshot): number[] {
  const bonusOrdinals = snapshot.bonuses
    .filter((bonus) => bonus.Leg === snapshot.activeLeg && bonus.Include)
    .map((bonus) => bonus.Ordinal);
  const stopOrdinals = snapshot.stops
    .filter((stop) => stop.Leg === snapshot.activeLeg)
    .map((stop) => stop.Ordinal);
  return [...bonusOrdinals, ...stopOrdinals];
}

/**
 * Include or exclude a bonus. A newly included bonus keeps the rest of the
 * route as saved: before leg start it is appended, after leg start it is
 * placed first. Exclude leaves the stored ordinal unchanged.
 */
export function setInclude(
  snapshot: Snapshot,
  bonusCode: string,
  include: boolean,
  now: Date,
): Snapshot {
  const current = snapshot.bonuses.find((bonus) => bonus.BonusCode === bonusCode);
  if (!current) {
    throw new Error(`Bonus not found: ${bonusCode}`);
  }
  if (!include || current.Include) {
    return replaceBonus(snapshot, bonusCode, (bonus) => ({
      ...bonus,
      Include: include,
    }));
  }

  const ordinals = includedRouteOrdinals(snapshot);
  let ordinal = current.Ordinal;
  if (ordinals.length > 0) {
    ordinal = legHasStarted(snapshot, now)
      ? Math.min(...ordinals) - 1
      : Math.max(...ordinals) + 1;
  }
  return replaceBonus(snapshot, bonusCode, (bonus) => ({
    ...bonus,
    Include: true,
    Ordinal: ordinal,
  }));
}

/** In-order only: mark visited solely when this bonus is the next unvisited. */
export function setVisited(
  snapshot: Snapshot,
  bonusCode: string,
  visited: boolean,
): Snapshot {
  const key = `bonus:${bonusCode}`;
  if (visited) {
    if (nextVisitableKey(snapshot) !== key) return snapshot;
  } else if (lastVisitedKey(snapshot) !== key) {
    return snapshot;
  }
  return replaceBonus(snapshot, bonusCode, (bonus) => ({
    ...bonus,
    Visited: visited,
  }));
}

export function setLayover(
  snapshot: Snapshot,
  bonusCode: string,
  layoverMinutes: number,
): Snapshot {
  const minutes = Math.max(0, Math.round(layoverMinutes));
  return replaceBonus(snapshot, bonusCode, (bonus) => ({
    ...bonus,
    LayoverMinutes: minutes,
  }));
}

export function setRideSettings(
  snapshot: Snapshot,
  settings: RideSettings,
): Snapshot {
  return parseSnapshot({ ...snapshot, settings });
}

/** Apply the current bonus layover default to included bonuses on the active leg. */
export function applyBonusLayoverDefault(
  snapshot: Snapshot,
  layoverMinutes: number,
): Snapshot {
  const minutes = Math.max(0, Math.round(layoverMinutes));
  return parseSnapshot({
    ...snapshot,
    bonuses: snapshot.bonuses.map((bonus) =>
      bonus.Leg === snapshot.activeLeg && bonus.Include
        ? { ...bonus, LayoverMinutes: minutes }
        : bonus,
    ),
  });
}

export function canMoveUp(snapshot: Snapshot, bonusCode: string): boolean {
  const bonuses = includedOnLeg(snapshot);
  const index = bonuses.findIndex((bonus) => bonus.BonusCode === bonusCode);
  return index > 0;
}

export function canMoveDown(snapshot: Snapshot, bonusCode: string): boolean {
  const bonuses = includedOnLeg(snapshot);
  const index = bonuses.findIndex((bonus) => bonus.BonusCode === bonusCode);
  return index >= 0 && index < bonuses.length - 1;
}

function shiftIncludedBonusOrdinals(
  snapshot: Snapshot,
  shouldShift: (ordinal: number) => boolean,
  delta: number,
  exceptBonusCode: string,
): Snapshot {
  let next = snapshot;
  for (const bonus of snapshot.bonuses) {
    if (
      bonus.Leg !== snapshot.activeLeg ||
      !bonus.Include ||
      bonus.BonusCode === exceptBonusCode ||
      !shouldShift(bonus.Ordinal)
    ) {
      continue;
    }
    next = replaceBonus(next, bonus.BonusCode, (item) => ({
      ...item,
      Ordinal: item.Ordinal + delta,
    }));
  }
  return next;
}

/**
 * Swap ordinals with the included neighbor. Does not renumber the list.
 * Equal ordinals still change order: the moved bonus is nudged past the
 * neighbor and any colliding included bonuses shift to keep a one-step move.
 */
export function moveBonus(
  snapshot: Snapshot,
  bonusCode: string,
  direction: "up" | "down",
): Snapshot {
  const allowed =
    direction === "up"
      ? canMoveUp(snapshot, bonusCode)
      : canMoveDown(snapshot, bonusCode);
  if (!allowed) return snapshot;

  const bonuses = includedOnLeg(snapshot);
  const index = bonuses.findIndex((bonus) => bonus.BonusCode === bonusCode);
  const neighbor = bonuses[direction === "up" ? index - 1 : index + 1];
  const current = bonuses[index];
  if (current.Ordinal !== neighbor.Ordinal) {
    return setOrdinals(snapshot, [
      { BonusCode: current.BonusCode, Ordinal: neighbor.Ordinal },
      { BonusCode: neighbor.BonusCode, Ordinal: current.Ordinal },
    ]);
  }

  if (direction === "down") {
    const target = neighbor.Ordinal + 1;
    const shifted = shiftIncludedBonusOrdinals(
      snapshot,
      (ordinal) => ordinal >= target,
      1,
      current.BonusCode,
    );
    return setOrdinals(shifted, [
      { BonusCode: current.BonusCode, Ordinal: target },
    ]);
  }

  const target = neighbor.Ordinal - 1;
  const shifted = shiftIncludedBonusOrdinals(
    snapshot,
    (ordinal) => ordinal <= target,
    -1,
    current.BonusCode,
  );
  return setOrdinals(shifted, [
    { BonusCode: current.BonusCode, Ordinal: target },
  ]);
}

/** Shift included-route ordinals on the active leg (bonuses and ops stops). */
export function shiftActiveRouteOrdinals(
  snapshot: Snapshot,
  shouldShift: (ordinal: number) => boolean,
  delta: number,
  except: { bonusCode?: string; stopId?: number } = {},
): Snapshot {
  let next = snapshot;
  for (const bonus of snapshot.bonuses) {
    if (
      bonus.Leg !== snapshot.activeLeg ||
      !bonus.Include ||
      bonus.BonusCode === except.bonusCode ||
      !shouldShift(bonus.Ordinal)
    ) {
      continue;
    }
    next = replaceBonus(next, bonus.BonusCode, (item) => ({
      ...item,
      Ordinal: item.Ordinal + delta,
    }));
  }
  for (const stop of snapshot.stops) {
    if (
      stop.Leg !== snapshot.activeLeg ||
      stop.StopId === except.stopId ||
      !shouldShift(stop.Ordinal)
    ) {
      continue;
    }
    next = applyStopOrdinal(next, stop.StopId, stop.Ordinal + delta);
  }
  return next;
}

export function setOrdinals(
  snapshot: Snapshot,
  updates: { BonusCode: string; Ordinal: number }[],
): Snapshot {
  let next = snapshot;
  for (const update of updates) {
    next = replaceBonus(next, update.BonusCode, (bonus) => ({
      ...bonus,
      Ordinal: update.Ordinal,
    }));
  }
  return next;
}

export function setPosition(
  snapshot: Snapshot,
  position: Position | null,
): Snapshot {
  return parseSnapshot({ ...snapshot, position });
}

export function setPlannedHops(snapshot: Snapshot, hops: Hop[]): Snapshot {
  return parseSnapshot({ ...snapshot, hops });
}

export function setRemainingHops(snapshot: Snapshot, hops: Hop[]): Snapshot {
  return parseSnapshot({ ...snapshot, remainingHops: hops });
}

function hopRequest(
  fromBonusCode: string,
  toBonusCode: string,
  startLatitude: number,
  startLongitude: number,
  endLatitude: number,
  endLongitude: number,
): HopRequest {
  return hopRequestSchema.parse({
    fromBonusCode,
    toBonusCode,
    startLatitude,
    startLongitude,
    endLatitude,
    endLongitude,
  });
}

export function plannedHopRequests(snapshot: Snapshot): HopRequest[] {
  const bonuses = includedOnLeg(snapshot);
  const requests: HopRequest[] = [];
  for (let i = 0; i < bonuses.length - 1; i++) {
    const start = bonuses[i];
    const end = bonuses[i + 1];
    if (!hasCoordinates(start) || !hasCoordinates(end)) continue;
    requests.push(
      hopRequest(
        start.BonusCode,
        end.BonusCode,
        start.Latitude as number,
        start.Longitude as number,
        end.Latitude as number,
        end.Longitude as number,
      ),
    );
  }
  return requests;
}

/** Current location -> first unvisited included bonus (the only GPS-dependent hop). */
export function gpsHopRequest(snapshot: Snapshot): HopRequest | null {
  const first = unvisitedIncluded(snapshot)[0];
  if (!snapshot.position || !first || !hasCoordinates(first)) return null;
  return hopRequest(
    CURRENT_LOCATION,
    first.BonusCode,
    snapshot.position.latitude,
    snapshot.position.longitude,
    first.Latitude as number,
    first.Longitude as number,
  );
}

export function remainingHopRequests(snapshot: Snapshot): HopRequest[] {
  if (!snapshot.position) return [];
  const gps = gpsHopRequest(snapshot);
  return [...(gps ? [gps] : []), ...remainingBonusHopRequests(snapshot)];
}

/** Unvisited bonus -> bonus hops of the remaining chain; independent of GPS. */
export function remainingBonusHopRequests(snapshot: Snapshot): HopRequest[] {
  const bonuses = unvisitedIncluded(snapshot);
  const requests: HopRequest[] = [];
  for (let i = 0; i < bonuses.length - 1; i++) {
    const start = bonuses[i];
    const end = bonuses[i + 1];
    if (!hasCoordinates(start) || !hasCoordinates(end)) continue;
    requests.push(
      hopRequest(
        start.BonusCode,
        end.BonusCode,
        start.Latitude as number,
        start.Longitude as number,
        end.Latitude as number,
        end.Longitude as number,
      ),
    );
  }
  return requests;
}

export function mapsSearchUrl(bonus: Bonus): string | null {
  if (!hasCoordinates(bonus)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${bonus.Latitude},${bonus.Longitude}`;
}

export function wazeUrl(bonus: Bonus): string | null {
  if (!hasCoordinates(bonus)) return null;
  return `https://www.waze.com/ul?ll=${bonus.Latitude},${bonus.Longitude}&navigate=yes`;
}
