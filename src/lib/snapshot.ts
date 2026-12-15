import { z } from "zod";

export const CURRENT_LOCATION = "CURRENT_LOCATION";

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
  legs: z.array(legSchema),
  activeLeg: z.number().int(),
  hops: z.array(hopSchema),
  position: positionSchema.nullable(),
  remainingHops: z.array(hopSchema),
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

export function includedOnLeg(snapshot: Snapshot): Bonus[] {
  return snapshot.bonuses
    .filter((bonus) => bonus.Leg === snapshot.activeLeg && bonus.Include)
    .sort((a, b) => a.Ordinal - b.Ordinal);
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

export function setInclude(
  snapshot: Snapshot,
  bonusCode: string,
  include: boolean,
): Snapshot {
  return replaceBonus(snapshot, bonusCode, (bonus) => ({
    ...bonus,
    Include: include,
  }));
}

export function setVisited(
  snapshot: Snapshot,
  bonusCode: string,
  visited: boolean,
): Snapshot {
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

/** Swap ordinals with the included neighbor. Does not renumber the list. */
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
  const next = setOrdinals(snapshot, [
    { BonusCode: current.BonusCode, Ordinal: neighbor.Ordinal },
    { BonusCode: neighbor.BonusCode, Ordinal: current.Ordinal },
  ]);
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

export function remainingHopRequests(snapshot: Snapshot): HopRequest[] {
  if (!snapshot.position) return [];
  const bonuses = unvisitedIncluded(snapshot);
  const requests: HopRequest[] = [];
  const first = bonuses[0];
  if (snapshot.position && first && hasCoordinates(first)) {
    requests.push(
      hopRequest(
        CURRENT_LOCATION,
        first.BonusCode,
        snapshot.position.latitude,
        snapshot.position.longitude,
        first.Latitude as number,
        first.Longitude as number,
      ),
    );
  }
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
