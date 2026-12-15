import { loadSnapshot } from "../lib/load";
import { Ride } from "./ride";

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
    const snapshot = await loadSnapshot(parsePreferredLeg(params.leg));
    return <Ride initial={snapshot} />;
  } catch (error) {
    console.error("Failed to load the leg", error);
    return (
      <main className="mx-auto max-w-3xl p-4 text-xl">
        Could not load the leg.
      </main>
    );
  }
}
