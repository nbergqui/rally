import { loadLastKnownPosition } from "../lib/actions";
import { loadSnapshot } from "../lib/load";
import { RideLoader } from "./ride-loader";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function parsePreferredLeg(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value == null || value === "") return null;
  const leg = Number(value);
  return Number.isInteger(leg) ? leg : null;
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ leg?: string | string[] }>;
}) {
  try {
    const params = await searchParams;
    const [snapshot, lastKnownPosition] = await Promise.all([
      loadSnapshot(parsePreferredLeg(params.leg)),
      loadLastKnownPosition(),
    ]);
    return (
      <RideLoader initial={snapshot} lastKnownPosition={lastKnownPosition} />
    );
  } catch (error) {
    console.error("Failed to load the leg", error);
    return <RideLoader initial={null} lastKnownPosition={null} />;
  }
}
