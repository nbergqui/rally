import "server-only";

import { directionsRequestBody } from "./directions";
import type { HopRequest } from "./snapshot";

const DIRECTIONS_URL =
  "https://atlas.microsoft.com/route/directions?api-version=2025-01-01";

export class AzureDirectionsError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Azure Maps returned ${status}`);
    this.status = status;
  }
}

/** The only place the app calls Azure Maps Route Directions. */
export async function fetchDirections(request: HopRequest): Promise<unknown> {
  const key = process.env.AZURE_MAPS_KEY;
  if (!key) throw new Error("Azure Maps subscription key not configured");

  const response = await fetch(DIRECTIONS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/geo+json",
      "subscription-key": key,
    },
    body: JSON.stringify(directionsRequestBody(request)),
  });

  if (!response.ok) {
    throw new AzureDirectionsError(response.status);
  }
  return response.json();
}
