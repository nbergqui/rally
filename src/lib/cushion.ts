import {
  type Bonus,
  type Hop,
  type Snapshot,
  activeLegRecord,
  includedOnLeg,
  unvisitedIncluded,
} from "./snapshot";

export type StopRoute = {
  distanceMiles: number;
  travelTimeMinutes: number;
  runningDistanceMiles: number;
  runningTravelTimeMinutes: number;
};

export type Glance = {
  legNumber: number;
  timeLeft: string;
  cushion: string;
  cushionAhead: boolean;
  remainingMiles: number;
  remainingTime: string;
  remainingPoints: number;
  totalMiles: number;
  totalTime: string;
  totalPoints: number;
  nextStop: Bonus | null;
};

export type LegWindow = {
  timeLeft: string;
  referenceTime: string;
};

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
      ),
  );
}

export function totalMinutes(snapshot: Snapshot): number {
  return Math.round(
    sumTravel(snapshot.hops) +
      includedOnLeg(snapshot).reduce(
        (sum, bonus) => sum + bonus.LayoverMinutes,
        0,
      ),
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

export function cushionLabel(
  snapshot: Snapshot,
  now: Date,
): { label: string; ahead: boolean } | null {
  const window = legWindow(snapshot, now);
  if (!window) return null;
  const diffMinutes = parseClock(window.timeLeft) - remainingMinutes(snapshot);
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

export function nextStop(snapshot: Snapshot): Bonus | null {
  return unvisitedIncluded(snapshot)[0] ?? null;
}

export function glance(snapshot: Snapshot, now: Date): Glance | null {
  const window = legWindow(snapshot, now);
  const cushion = cushionLabel(snapshot, now);
  if (!window || !cushion) return null;
  return {
    legNumber: snapshot.activeLeg,
    timeLeft: window.timeLeft,
    cushion: cushion.label,
    cushionAhead: cushion.ahead,
    remainingMiles: remainingDistance(snapshot),
    remainingTime: formatHoursMinutes(remainingMinutes(snapshot)),
    remainingPoints: remainingPoints(snapshot),
    totalMiles: totalDistance(snapshot),
    totalTime: formatHoursMinutes(totalMinutes(snapshot)),
    totalPoints: totalPoints(snapshot),
    nextStop: nextStop(snapshot),
  };
}

function hopTo(hops: Hop[], bonusCode: string): Hop | undefined {
  return hops.find((hop) => hop.toBonusCode === bonusCode);
}

/**
 * Per-stop hop detail. The first unvisited stop uses the GPS hop when a
 * position is loaded. Later stops use the planned hop that arrives at that
 * bonus, including when that hop leaves a stop already marked visited.
 */
export function stopRoute(
  snapshot: Snapshot,
  bonusCode: string,
): StopRoute | null {
  const bonus = includedOnLeg(snapshot).find(
    (item) => item.BonusCode === bonusCode,
  );
  if (!bonus || !bonus.Latitude || !bonus.Longitude) return null;

  const unvisited = unvisitedIncluded(snapshot);
  const bonusIndex = unvisited.findIndex(
    (item) => item.BonusCode === bonusCode,
  );
  if (bonusIndex === -1) return null;

  const route =
    bonusIndex === 0 && snapshot.position
      ? hopTo(snapshot.remainingHops, bonusCode)
      : hopTo(snapshot.hops, bonusCode);
  if (!route) return null;

  let runningDistanceMiles = 0;
  let runningTravelTimeMinutes = 0;
  for (let i = 0; i <= bonusIndex; i++) {
    const current = unvisited[i];
    const currentRoute =
      i === 0 && snapshot.position
        ? hopTo(snapshot.remainingHops, current.BonusCode)
        : hopTo(snapshot.hops, current.BonusCode);
    if (currentRoute) {
      runningDistanceMiles += currentRoute.distanceMiles;
      runningTravelTimeMinutes += currentRoute.travelTimeMinutes;
    }
    if (i < bonusIndex) {
      runningTravelTimeMinutes += current.LayoverMinutes || 0;
    }
  }

  return {
    distanceMiles: Math.round(route.distanceMiles),
    travelTimeMinutes: route.travelTimeMinutes,
    runningDistanceMiles: Math.round(runningDistanceMiles),
    runningTravelTimeMinutes: Number(runningTravelTimeMinutes.toFixed(2)),
  };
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
  const window = legWindow(snapshot, now);
  const route = stopRoute(snapshot, bonusCode);
  if (!window || !route) return null;
  const refTime = new Date(window.referenceTime);
  return new Date(refTime.getTime() + route.runningTravelTimeMinutes * 60 * 1000);
}
