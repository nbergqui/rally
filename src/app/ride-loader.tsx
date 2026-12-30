"use client";

import { useEffect, useState } from "react";
import { readRideSnapshot } from "../lib/ride-snapshot";
import type { Position, Snapshot } from "../lib/snapshot";
import { Ride } from "./ride";

const NO_SAVED_RIDE =
  "Could not load the ride. No saved ride is on this device.";

export function RideLoader({
  initial,
  lastKnownPosition = null,
}: {
  initial: Snapshot | null;
  lastKnownPosition?: Position | null;
}) {
  const [saved, setSaved] = useState<Snapshot | null | undefined>(
    initial ? null : undefined,
  );

  useEffect(() => {
    if (initial) return;
    setSaved(readRideSnapshot());
  }, [initial]);

  useEffect(() => {
    if (initial || !saved) return;
    const onOnline = () => window.location.reload();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [initial, saved]);

  if (initial) {
    return <Ride initial={initial} lastKnownPosition={lastKnownPosition} />;
  }

  if (saved === undefined) {
    return (
      <main className="mx-auto max-w-3xl p-4 text-xl">Loading saved ride…</main>
    );
  }

  if (saved) {
    return (
      <Ride
        initial={saved}
        lastKnownPosition={saved.position ?? lastKnownPosition}
        openedFromSaved
      />
    );
  }

  return (
    <main className="mx-auto max-w-3xl p-4 text-xl">{NO_SAVED_RIDE}</main>
  );
}
