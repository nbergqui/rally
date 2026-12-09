import { loadSnapshot } from "../lib/load";
import { Ride } from "./ride";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function Page() {
  try {
    const snapshot = await loadSnapshot();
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
