import "server-only";

import { Prisma } from "../../generated/prisma/client";
import {
  directionsCacheKey,
  directionsRequestBody,
  hopFromDirections,
  isCurrentDirections,
  trimDirections,
} from "./directions";
import type { Hop, HopRequest } from "./snapshot";
import { getPrisma } from "./db";

const DIRECTIONS_URL =
  "https://atlas.microsoft.com/route/directions?api-version=2025-01-01";

function cacheId(request: HopRequest) {
  const key = directionsCacheKey(request);
  return {
    StartLatitude: key.startLatitude,
    StartLongitude: key.startLongitude,
    EndLatitude: key.endLatitude,
    EndLongitude: key.endLongitude,
  };
}

async function readCache(request: HopRequest): Promise<unknown | null> {
  const row = await getPrisma().rallyDirectionsCache.findUnique({
    where: {
      StartLatitude_StartLongitude_EndLatitude_EndLongitude: cacheId(request),
    },
  });
  if (!row?.ResponseJson) return null;
  try {
    return JSON.parse(row.ResponseJson);
  } catch {
    return null;
  }
}

async function writeCache(request: HopRequest, responseJson: string) {
  const id = cacheId(request);
  const where = {
    StartLatitude_StartLongitude_EndLatitude_EndLongitude: id,
  };
  const existing = await getPrisma().rallyDirectionsCache.findUnique({
    where,
    select: { StartLatitude: true },
  });
  if (existing) {
    await getPrisma().rallyDirectionsCache.update({
      where,
      data: { ResponseJson: responseJson, CreatedAt: new Date() },
    });
    return;
  }
  try {
    await getPrisma().rallyDirectionsCache.create({
      data: {
        ...id,
        ResponseJson: responseJson,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      await getPrisma().rallyDirectionsCache.update({
        where,
        data: { ResponseJson: responseJson, CreatedAt: new Date() },
      });
      return;
    }
    throw error;
  }
}

async function fetchDirections(request: HopRequest): Promise<unknown> {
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
    throw new Error(`Azure Maps returned ${response.status}`);
  }
  return response.json();
}

export async function getHop(request: HopRequest): Promise<Hop | null> {
  const cached = await readCache(request);
  if (isCurrentDirections(cached)) {
    return hopFromDirections(request, cached);
  }

  console.log(
    `Directions cache miss ${request.fromBonusCode} -> ${request.toBonusCode}`,
  );
  const fresh = await fetchDirections(request);
  const trimmed = trimDirections(fresh);
  const hop = hopFromDirections(request, fresh);
  if (!trimmed || !hop) return null;
  await writeCache(request, trimmed);
  return hop;
}

export async function getHops(requests: HopRequest[]): Promise<Hop[]> {
  const hops: Hop[] = [];
  for (const request of requests) {
    try {
      const hop = await getHop(request);
      if (hop) hops.push(hop);
    } catch (error) {
      console.error(
        `Failed hop ${request.fromBonusCode} -> ${request.toBonusCode}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return hops;
}
