"use client";

import { useEffect, useRef, useState } from "react";
import {
  fetchHops,
  persistInclude,
  persistLastKnownPosition,
  persistLayover,
  persistOrdinals,
  persistVisited,
} from "../lib/actions";
import {
  eta,
  formatHopTime,
  glance,
  gpsMissingReasonFromCode,
  stopRoute,
  type Glance,
  type GpsMissingReason,
} from "../lib/cushion";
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
  availableOnLeg,
  canMoveDown,
  canMoveUp,
  includedOnLeg,
  mapsSearchUrl,
  moveBonus,
  orderedLegs,
  plannedHopRequests,
  remainingHopRequests,
  setActiveLeg,
  setInclude,
  setLayover,
  setPlannedHops,
  setPosition,
  setRemainingHops,
  setVisited,
  wazeUrl,
  type Bonus,
  type Position,
  type Snapshot,
} from "../lib/snapshot";
import { formatEtaClock } from "../lib/timezone";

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

const checklist = [
  {
    title: "Bonus",
    items: [
      "Check Rally Book",
      "Picture: Angle, Distance",
      "Submit Bonus (Audio, Lat, Lon)",
      "Pack Flag!",
    ],
  },
  {
    title: "Meal",
    items: [
      "Start Clock",
      "Picture: Flag, Food, Menu",
      "End Clock",
      "Submit Bonus (Time, Lat, Lon)",
      "Pack Flag!",
    ],
  },
  {
    title: "Rest",
    items: [
      "Start Clock",
      "Aux Power Off",
      "Bubbler Off",
      "Bubbler On",
      "Aux Power On",
      "Picture: Rider's Choice",
      "End Clock",
      "Submit Bonus (Time, Lat, Lon)",
    ],
  },
  { title: "Gas", items: ["Reset Odometer"] },
  {
    title: "All",
    items: ["Trash", "Snack", "Yeti", "Gear Change", "Helmet Charger"],
  },
];

export function Ride({
  initial,
  lastKnownPosition = null,
}: {
  initial: Snapshot;
  lastKnownPosition?: Position | null;
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [now, setNow] = useState(() => new Date());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [figuresReady, setFiguresReady] = useState(false);
  const [liveGps, setLiveGps] = useState(false);
  const [gpsMissingReason, setGpsMissingReason] =
    useState<GpsMissingReason>("unknown");
  const [openAvailable, setOpenAvailable] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const revision = useRef(0);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  function publish(next: Snapshot) {
    snapshotRef.current = next;
    setSnapshot(next);
  }

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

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

  useEffect(() => {
    let cancelled = false;
    const revAtStart = revision.current;

    type Fix =
      | { ok: true; latitude: number; longitude: number }
      | { ok: false; reason: GpsMissingReason };

    const positionPromise = new Promise<Fix>((resolve) => {
      if (!navigator.geolocation) {
        resolve({ ok: false, reason: gpsMissingReasonFromCode(null) });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) =>
          resolve({
            ok: true,
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          }),
        (error) =>
          resolve({
            ok: false,
            reason: gpsMissingReasonFromCode(error.code),
          }),
        { enableHighAccuracy: true, timeout: 10000 },
      );
    });

    (async () => {
      try {
        const fix = await positionPromise;
        if (cancelled) return;

        let here: Position | null = null;
        let gotLiveGps = false;
        if (fix.ok) {
          here = { latitude: fix.latitude, longitude: fix.longitude };
          gotLiveGps = true;
          writeLocalLastPosition(here);
          void persistLastKnownPosition(here).catch(() => {
            // Local storage still holds the fix if the network save fails.
          });
        } else {
          setGpsMissingReason(fix.reason);
          here = readLocalLastPosition() ?? lastKnownPosition;
        }

        setLiveGps(gotLiveGps);
        const positioned = setPosition(snapshotRef.current, here);
        publish(positioned);
        if (revision.current !== revAtStart) {
          const rev = revision.current;
          const remaining = here
            ? await fetchHops(remainingHopRequests(positioned))
            : [];
          if (cancelled || revision.current !== rev) return;
          publish(setRemainingHops(snapshotRef.current, remaining));
          setFiguresReady(true);
          return;
        }
        const [planned, remaining] = await Promise.all([
          fetchHops(plannedHopRequests(positioned)),
          here ? fetchHops(remainingHopRequests(positioned)) : Promise.resolve([]),
        ]);
        if (cancelled || revision.current !== revAtStart) return;
        publish(
          setRemainingHops(
            setPlannedHops(snapshotRef.current, planned),
            remaining,
          ),
        );
        setFiguresReady(true);
      } catch {
        if (!cancelled) setSaveError("Drive times did not load");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initial, lastKnownPosition]);

  async function refreshHops(next: Snapshot, rev: number, mode: "all" | "remaining") {
    const planned =
      mode === "all" ? await fetchHops(plannedHopRequests(next)) : null;
    const remaining = next.position
      ? await fetchHops(remainingHopRequests(next))
      : [];
    if (revision.current !== rev) return;
    let updated = snapshotRef.current;
    if (planned) updated = setPlannedHops(updated, planned);
    updated = setRemainingHops(updated, remaining);
    publish(updated);
    setFiguresReady(true);
  }

  async function onInclude(bonus: Bonus, include: boolean) {
    const rev = ++revision.current;
    const next = setInclude(snapshotRef.current, bonus.BonusCode, include);
    publish(next);
    try {
      await persistInclude(bonus.BonusCode, include);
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
    const rev = ++revision.current;
    const next = setVisited(snapshotRef.current, bonus.BonusCode, visited);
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

  async function onLayover(bonus: Bonus, layoverMinutes: number) {
    const next = setLayover(snapshotRef.current, bonus.BonusCode, layoverMinutes);
    publish(next);
    try {
      await persistLayover(bonus.BonusCode, next.bonuses.find((item) => item.BonusCode === bonus.BonusCode)?.LayoverMinutes ?? 0);
      setSaveError(null);
    } catch {
      setSaveError("Not saved");
    }
  }

  async function onMove(bonus: Bonus, direction: "up" | "down") {
    const previous = snapshotRef.current;
    const next = moveBonus(previous, bonus.BonusCode, direction);
    if (next === previous) return;
    const rev = ++revision.current;
    publish(next);
    const updates = includedOnLeg(next)
      .filter((item) => {
        const before = previous.bonuses.find(
          (bonusBefore) => bonusBefore.BonusCode === item.BonusCode,
        );
        return before != null && before.Ordinal !== item.Ordinal;
      })
      .map((item) => ({ BonusCode: item.BonusCode, Ordinal: item.Ordinal }));
    try {
      await persistOrdinals(updates);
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

  const view = glance(snapshot, now, {
    gpsMissingReason,
    liveGps,
  });
  const included = includedOnLeg(snapshot);
  const available = availableOnLeg(snapshot);

  return (
    <main className="mx-auto max-w-3xl px-3 py-4">
      {saveError ? (
        <p className="mb-3 text-lg text-red-600">{saveError}</p>
      ) : null}
      <Glance view={view} ready={figuresReady} />
      <NextStop
        snapshot={snapshot}
        now={now}
        gpsMissingReason={gpsMissingReason}
        liveGps={liveGps}
      />

      <h2 className="mt-8 text-xl font-semibold">Included: {included.length}</h2>
      {included.length === 0 ? (
        <p className="mt-2">No included bonuses available.</p>
      ) : (
        included.map((bonus) => (
          <IncludedStop
            key={bonus.BonusCode}
            bonus={bonus}
            snapshot={snapshot}
            now={now}
            onInclude={onInclude}
            onVisited={onVisited}
            onLayover={onLayover}
            onMove={onMove}
          />
        ))
      )}

      <h2 className="mt-8 text-xl font-semibold">Available: {available.length}</h2>
      {available.length === 0 ? (
        <p className="mt-2">No not included bonuses available.</p>
      ) : (
        available.map((bonus) => (
          <details
            key={bonus.BonusCode}
            className="border-b border-neutral-300 py-2"
            open={openAvailable === bonus.BonusCode}
            onToggle={(event) => {
              const open = event.currentTarget.open;
              setOpenAvailable(open ? bonus.BonusCode : null);
            }}
          >
            <summary className="cursor-pointer py-2 text-lg">
              {bonus.BonusCode} | {bonus.BonusName} | {bonus.Points}p
            </summary>
            <StopLinks bonus={bonus} />
            <label className="mt-4 flex min-h-11 items-center gap-3 text-lg">
              <input
                type="checkbox"
                checked={bonus.Include}
                onChange={(event) => onInclude(bonus, event.target.checked)}
              />
              Include
            </label>
          </details>
        ))
      )}

      <section className="mt-10">
        <button
          type="button"
          className="min-h-11 rounded bg-neutral-800 px-4 text-white"
          onClick={() => setChecks({})}
        >
          Clear Checklist
        </button>
        {checklist.map((group) => (
          <div key={group.title} className="mt-4">
            <h3 className="text-lg font-semibold">{group.title}</h3>
            <ul>
              {group.items.map((item, index) => {
                const id = `${group.title}-${index}`;
                const showRule = group.title === "Rest" && item === "Bubbler On";
                return (
                  <li key={id}>
                    {showRule ? <hr className="my-2" /> : null}
                    <label className="flex min-h-11 items-center gap-3 py-1 text-lg">
                      <input
                        type="checkbox"
                        checked={checks[id] ?? false}
                        onChange={(event) =>
                          setChecks((current) => ({
                            ...current,
                            [id]: event.target.checked,
                          }))
                        }
                      />
                      {item}
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <LegPicker
        snapshot={snapshot}
        onSwitchLeg={onSwitchLeg}
      />
    </main>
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
    <details className="mt-12 border-t border-neutral-300 pt-4 text-neutral-600">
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
        {view.legNumber} | {view.timeLeft} |{" "}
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

function NextStop({
  snapshot,
  now,
  gpsMissingReason,
  liveGps,
}: {
  snapshot: Snapshot;
  now: Date;
  gpsMissingReason: GpsMissingReason;
  liveGps: boolean;
}) {
  const stop = glance(snapshot, now, { gpsMissingReason, liveGps })?.nextStop;
  if (!stop) {
    return <p className="mt-6 text-2xl">No stops left</p>;
  }
  const route = stopRoute(snapshot, stop.BonusCode);
  const arrival = eta(snapshot, stop.BonusCode, now);
  return (
    <section className="mt-6 rounded border border-neutral-300 p-3">
      <p className="text-sm uppercase tracking-wide text-neutral-600">Next</p>
      <p className="text-3xl font-semibold leading-tight">
        {stop.BonusCode} | {stop.BonusName}
      </p>
      <p className="mt-1 text-xl">
        {stop.Points}p | {stop.LayoverMinutes} min
        {route
          ? ` | ${formatHopTime(route.travelTimeMinutes)}, ${route.distanceMiles}m`
          : ""}
      </p>
      {arrival ? (
        <p className="mt-1 text-xl">
          ETA{" "}
          {formatEtaClock(arrival, {
            latitude: stop.Latitude,
            longitude: stop.Longitude,
          })}
        </p>
      ) : null}
    </section>
  );
}

function IncludedStop({
  bonus,
  snapshot,
  now,
  onInclude,
  onVisited,
  onLayover,
  onMove,
}: {
  bonus: Bonus;
  snapshot: Snapshot;
  now: Date;
  onInclude: (bonus: Bonus, include: boolean) => void;
  onVisited: (bonus: Bonus, visited: boolean) => void;
  onLayover: (bonus: Bonus, minutes: number) => void;
  onMove: (bonus: Bonus, direction: "up" | "down") => void;
}) {
  const route = stopRoute(snapshot, bonus.BonusCode);
  const arrival = eta(snapshot, bonus.BonusCode, now);
  const layoverNeedsAttention =
    bonus.LayoverMinutes !== 0 && bonus.LayoverMinutes !== 10;
  return (
    <details className="border-b border-neutral-300 py-1">
      <summary
        className={`cursor-pointer py-3 text-lg ${bonus.Visited ? "bg-green-600 px-2 text-white" : ""}`}
      >
        {bonus.BonusCode} | {bonus.BonusName} | {bonus.Points}p |{" "}
        <span className={layoverNeedsAttention && !bonus.Visited ? "text-red-600" : ""}>
          {bonus.LayoverMinutes}
        </span>
      </summary>
      <div className="py-3 text-lg">
        <p>
          {bonus.Description} | Hours: {bonus.AvailableHours}
        </p>
        <StopLinks bonus={bonus} />
        <label className="mt-4 flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            checked={bonus.Visited}
            onChange={(event) => onVisited(bonus, event.target.checked)}
          />
          Visited
        </label>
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
            From previous: {formatHopTime(route.travelTimeMinutes)}, {route.distanceMiles}m
            <br />
            Running total: {formatHopTime(route.runningTravelTimeMinutes)},{" "}
            {route.runningDistanceMiles}m
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            Layover
            <input
              type="number"
              min={0}
              className="w-24 border border-neutral-400 px-2 py-2 text-lg"
              value={bonus.LayoverMinutes}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (!Number.isFinite(value)) return;
                onLayover(bonus, value);
              }}
            />
          </label>
          <button
            type="button"
            className="min-h-11 min-w-11 border border-neutral-400 px-3 disabled:opacity-40"
            disabled={!canMoveUp(snapshot, bonus.BonusCode)}
            onClick={() => onMove(bonus, "up")}
          >
            Up
          </button>
          <button
            type="button"
            className="min-h-11 min-w-11 border border-neutral-400 px-3 disabled:opacity-40"
            disabled={!canMoveDown(snapshot, bonus.BonusCode)}
            onClick={() => onMove(bonus, "down")}
          >
            Down
          </button>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              checked={bonus.Include}
              onChange={(event) => onInclude(bonus, event.target.checked)}
            />
            Include
          </label>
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
        className="inline-flex min-h-11 flex-1 items-center justify-center bg-neutral-800 text-white"
        href={maps}
        target="_blank"
        rel="noopener noreferrer"
      >
        Maps
      </a>
      <a
        className="inline-flex min-h-11 flex-1 items-center justify-center bg-neutral-800 text-white"
        href={waze}
        target="_blank"
        rel="noopener noreferrer"
      >
        Waze
      </a>
    </div>
  );
}
