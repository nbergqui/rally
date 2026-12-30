import "server-only";

import { Prisma } from "../../generated/prisma/client";
import { AzureDirectionsError, fetchDirections } from "./azure-directions";
import {
  directionsCacheId,
  directionsCacheKey,
  hopFromDirections,
  isCurrentDirections,
  trimDirections,
} from "./directions";
import type { Hop, HopRequest } from "./snapshot";
import { getPrisma } from "./db";

/**
 * Pairs Azure cannot route (400/404, or a 200 without a route path) are not
 * cached in SQL, so remember them per server process instead of re-calling
 * Azure on every include / reorder. Transient failures (429, 5xx, network)
 * are not remembered and retry on the next request.
 */
const UNROUTABLE_TTL_MS = 60 * 60 * 1000;
const unroutableUntil = new Map<string, number>();

/** One Azure call per cache key even when two requests miss concurrently. */
const inFlight = new Map<string, Promise<Hop | null>>();

type HopSource = "cache" | "azure" | "shared" | "skipped" | "unroutable";

function cacheId(request: HopRequest) {
  const key = directionsCacheKey(request);
  return {
    StartLatitude: key.startLatitude,
    StartLongitude: key.startLongitude,
    EndLatitude: key.endLatitude,
    EndLongitude: key.endLongitude,
  };
}

function hopLabel(request: HopRequest): string {
  return `${request.fromBonusCode} -> ${request.toBonusCode}`;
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

/**
 * Manual cache clear: delete every RallyDirectionsCache row and forget
 * unroutable pairs so the next request asks Azure again. Returns rows deleted.
 */
export async function deleteDirectionsCache(): Promise<number> {
  const { count } = await getPrisma().rallyDirectionsCache.deleteMany({});
  unroutableUntil.clear();
  console.log(`Directions cache cleared: ${plural(count, "row")} deleted`);
  return count;
}

function markUnroutable(request: HopRequest) {
  unroutableUntil.set(directionsCacheId(request), Date.now() + UNROUTABLE_TTL_MS);
}

function isUnroutable(request: HopRequest): boolean {
  const id = directionsCacheId(request);
  const until = unroutableUntil.get(id);
  if (until == null) return false;
  if (until > Date.now()) return true;
  unroutableUntil.delete(id);
  return false;
}

async function fetchAndCache(request: HopRequest): Promise<Hop | null> {
  let fresh: unknown;
  try {
    fresh = await fetchDirections(request);
  } catch (error) {
    if (
      error instanceof AzureDirectionsError &&
      (error.status === 400 || error.status === 404)
    ) {
      markUnroutable(request);
    }
    throw error;
  }
  const trimmed = trimDirections(fresh);
  const hop = hopFromDirections(request, fresh);
  if (!trimmed || !hop) {
    markUnroutable(request);
    return null;
  }
  try {
    await writeCache(request, trimmed);
  } catch (error) {
    // The Azure call is already paid for; still use the hop this time.
    console.error(
      `Directions cache write failed ${hopLabel(request)}`,
      error instanceof Error ? error.message : error,
    );
  }
  return hop;
}

async function resolveHop(
  request: HopRequest,
  allowAzure: boolean,
): Promise<{ hop: Hop | null; source: HopSource }> {
  const cached = await readCache(request);
  if (isCurrentDirections(cached)) {
    return { hop: hopFromDirections(request, cached), source: "cache" };
  }

  if (!allowAzure) {
    console.log(
      `Directions cache miss ${hopLabel(request)} (cache-only, Azure skipped)`,
    );
    return { hop: null, source: "skipped" };
  }
  if (isUnroutable(request)) {
    return { hop: null, source: "unroutable" };
  }

  const id = directionsCacheId(request);
  const pending = inFlight.get(id);
  if (pending) {
    const hop = await pending;
    return {
      hop: hop && {
        ...hop,
        fromBonusCode: request.fromBonusCode,
        toBonusCode: request.toBonusCode,
      },
      source: "shared",
    };
  }

  console.log(`Directions cache miss ${hopLabel(request)} (calling Azure Maps)`);
  const promise = fetchAndCache(request).finally(() => inFlight.delete(id));
  inFlight.set(id, promise);
  return { hop: await promise, source: "azure" };
}

/** Cache-first. With `allowAzure: false` a miss returns null instead of calling Azure. */
export async function getHop(
  request: HopRequest,
  { allowAzure = true }: { allowAzure?: boolean } = {},
): Promise<Hop | null> {
  return (await resolveHop(request, allowAzure)).hop;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

async function resolveHops(
  label: string,
  entries: { request: HopRequest; allowAzure: boolean }[],
): Promise<Hop[]> {
  const hops: Hop[] = [];
  const tally = { cache: 0, azure: 0, shared: 0, skipped: 0, unroutable: 0, failed: 0 };
  for (const { request, allowAzure } of entries) {
    try {
      const { hop, source } = await resolveHop(request, allowAzure);
      tally[source] += 1;
      if (hop) hops.push(hop);
    } catch (error) {
      tally.failed += 1;
      console.error(
        `Failed hop ${hopLabel(request)}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  if (entries.length > 0) {
    const extras = [
      tally.shared ? `${tally.shared} shared in-flight` : null,
      tally.skipped ? `${tally.skipped} cache-only misses` : null,
      tally.unroutable ? `${tally.unroutable} known unroutable` : null,
      tally.failed ? `${tally.failed} failed` : null,
    ].filter(Boolean);
    console.log(
      `${label}: ${plural(tally.azure, "Azure call")}, ${plural(tally.cache, "cache hit")}` +
        (extras.length ? `, ${extras.join(", ")}` : ""),
    );
  }
  return hops;
}

export async function getHops(requests: HopRequest[]): Promise<Hop[]> {
  return resolveHops(
    "Directions",
    requests.map((request) => ({ request, allowAzure: true })),
  );
}

/**
 * GPS refresh: at most one Azure call (current location -> next unvisited
 * bonus). Bonus -> bonus hops are read from RallyDirectionsCache only; a miss
 * there is skipped rather than sent to Azure.
 */
export async function getGpsRefreshHops(
  live: HopRequest | null,
  cachedOnly: HopRequest[],
): Promise<Hop[]> {
  return resolveHops("GPS refresh directions", [
    ...(live ? [{ request: live, allowAzure: true }] : []),
    ...cachedOnly.map((request) => ({ request, allowAzure: false })),
  ]);
}
