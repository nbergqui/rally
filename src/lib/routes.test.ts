import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  plannedHopRequests,
  remainingBonusHopRequests,
  remainingHopRequests,
  setPosition,
  setVisited,
  type Bonus,
  type HopRequest,
  type Position,
  type Snapshot,
} from "./snapshot";

const fake = vi.hoisted(() => {
  class PrismaClientKnownRequestError extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  }

  type CacheId = {
    StartLatitude: number;
    StartLongitude: number;
    EndLatitude: number;
    EndLongitude: number;
  };

  // SQL Server Decimal(9,6): values are rounded on insert, but a lookup
  // parameter is compared at its own precision.
  const columns = (id: CacheId) => [
    id.StartLatitude,
    id.StartLongitude,
    id.EndLatitude,
    id.EndLongitude,
  ];
  const storedKey = (id: CacheId) =>
    columns(id)
      .map((value) => Number(value.toFixed(6)))
      .join("|");
  const lookupKey = (id: CacheId) => columns(id).join("|");

  const rows = new Map<string, string>();
  const idOf = (where: Record<string, CacheId>) =>
    where.StartLatitude_StartLongitude_EndLatitude_EndLongitude;

  const rallyDirectionsCache = {
    findUnique: async ({ where }: { where: Record<string, CacheId> }) => {
      const id = idOf(where);
      const json = rows.get(lookupKey(id));
      return json == null ? null : { ...id, ResponseJson: json };
    },
    create: async ({ data }: { data: CacheId & { ResponseJson: string } }) => {
      const key = storedKey(data);
      if (rows.has(key)) throw new PrismaClientKnownRequestError("P2002");
      rows.set(key, data.ResponseJson);
    },
    update: async ({
      where,
      data,
    }: {
      where: Record<string, CacheId>;
      data: { ResponseJson: string };
    }) => {
      const key = lookupKey(idOf(where));
      if (!rows.has(key)) throw new PrismaClientKnownRequestError("P2025");
      rows.set(key, data.ResponseJson);
    },
    deleteMany: async () => {
      const count = rows.size;
      rows.clear();
      return { count };
    },
  };

  return {
    rows,
    storedKey,
    PrismaClientKnownRequestError,
    prisma: { rallyDirectionsCache },
  };
});

vi.mock("server-only", () => ({}));
vi.mock("../../generated/prisma/client", () => ({
  Prisma: { PrismaClientKnownRequestError: fake.PrismaClientKnownRequestError },
}));
vi.mock("./db", () => ({ getPrisma: () => fake.prisma }));
vi.mock("./azure-directions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./azure-directions")>()),
  fetchDirections: vi.fn(),
}));

type Routes = typeof import("./routes");
type Azure = typeof import("./azure-directions");
type Memory = typeof import("./hop-memory");

let routes: Routes;
let azure: Azure;
let HopMemory: Memory["HopMemory"];

function azureRoute(meters: number, seconds: number) {
  return {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { type: "Waypoint" } },
      {
        type: "Feature",
        properties: {
          type: "RoutePath",
          distanceInMeters: meters,
          durationInSeconds: seconds,
          legs: [{ distanceInMeters: meters }],
        },
      },
    ],
  };
}

function fetchDirections() {
  return vi.mocked(azure.fetchDirections);
}

/** Requests Azure was actually called for, as "FROM->TO". */
function azureCalls(): string[] {
  return fetchDirections().mock.calls.map(
    ([request]) => `${request.fromBonusCode}->${request.toBonusCode}`,
  );
}

function seedRow(request: HopRequest, value: unknown) {
  fake.rows.set(
    fake.storedKey({
      StartLatitude: request.startLatitude,
      StartLongitude: request.startLongitude,
      EndLatitude: request.endLatitude,
      EndLongitude: request.endLongitude,
    }),
    JSON.stringify(value),
  );
}

const LEG = 3;

function bonus(code: string, ordinal: number, latitude: number, longitude: number): Bonus {
  return {
    BonusID: ordinal,
    BonusCode: code,
    BonusName: code,
    Points: 100,
    Latitude: latitude,
    Longitude: longitude,
    AvailableHours: null,
    Description: null,
    Leg: LEG,
    Ordinal: ordinal,
    Include: true,
    Visited: false,
    LayoverMinutes: 5,
  };
}

/** Bonus coordinates as loaded from Decimal(9,4), plus a gas placeholder stop. */
function ride(): Snapshot {
  return {
    bonuses: [
      bonus("A", 1, 41.6881, -91.5656),
      bonus("B", 2, 42.0347, -91.6623),
      bonus("C", 3, 42.5006, -92.3421),
      bonus("D", 4, 43.1502, -93.2017),
    ],
    stops: [
      {
        StopId: 1,
        Leg: LEG,
        StopType: "gas",
        Ordinal: 2,
        DwellMinutes: 10,
        Visited: false,
        ScheduledMinutes: null,
      },
    ],
    legs: [
      {
        LegId: 1,
        Leg: LEG,
        StartTime: "2026-12-08T15:00:00.000Z",
        CheckpointTime: "2026-12-10T15:00:00.000Z",
      },
    ],
    activeLeg: LEG,
    hops: [],
    position: null,
    remainingHops: [],
  };
}

const gps1: Position = { latitude: 41.50012345, longitude: -91.40098765 };
const gps2: Position = { latitude: 41.61234987, longitude: -91.48765123 };
const gps3: Position = { latitude: 41.66543219, longitude: -91.55012399 };

beforeEach(async () => {
  vi.resetModules();
  fake.rows.clear();
  routes = await import("./routes");
  azure = await import("./azure-directions");
  HopMemory = (await import("./hop-memory")).HopMemory;
  fetchDirections().mockReset();
  fetchDirections().mockImplementation(async () => azureRoute(16093.4, 600));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getHops / getGpsRefreshHops: one live call per GPS refresh", () => {
  it("after a warm page load, a GPS refresh makes one Azure call and serves bonus hops from cache", async () => {
    const positioned = setPosition(ride(), gps1);
    await routes.getHops(plannedHopRequests(positioned));
    await routes.getHops(remainingHopRequests(positioned));
    expect(azureCalls()).toEqual([
      "A->B",
      "B->C",
      "C->D",
      `CURRENT_LOCATION->A`,
    ]);

    fetchDirections().mockClear();
    const moved = setPosition(positioned, gps2);
    const [gps, ...bonusHops] = remainingHopRequests(moved);
    const hops = await routes.getGpsRefreshHops(gps, bonusHops);

    expect(fetchDirections()).toHaveBeenCalledTimes(1);
    expect(fetchDirections()).toHaveBeenCalledWith(gps);
    expect(hops.map((hop) => `${hop.fromBonusCode}->${hop.toBonusCode}`)).toEqual([
      "CURRENT_LOCATION->A",
      "A->B",
      "B->C",
      "C->D",
    ]);
    expect(console.log).toHaveBeenCalledWith(
      "GPS refresh directions: 1 Azure call, 3 cache hits",
    );
  });

  it("a full remaining-chain request with a new GPS fix (visit, reload) still costs one Azure call", async () => {
    const positioned = setPosition(ride(), gps1);
    await routes.getHops(plannedHopRequests(positioned));
    fetchDirections().mockClear();

    await routes.getHops(remainingHopRequests(setPosition(positioned, gps2)));
    expect(azureCalls()).toEqual(["CURRENT_LOCATION->A"]);

    fetchDirections().mockClear();
    const visited = setPosition(setVisited(positioned, "A", true), gps3);
    await routes.getHops(remainingHopRequests(visited));
    expect(azureCalls()).toEqual(["CURRENT_LOCATION->B"]);
  });

  it("never sends cache-only bonus hops to Azure, even on a cold cache", async () => {
    const positioned = setPosition(ride(), gps1);
    const [gps, ...bonusHops] = remainingHopRequests(positioned);
    const hops = await routes.getGpsRefreshHops(gps, bonusHops);

    expect(azureCalls()).toEqual(["CURRENT_LOCATION->A"]);
    expect(hops).toHaveLength(1);
  });

  it("keeps gas/meal/rest placeholders out of every hop chain", () => {
    const positioned = setPosition(ride(), gps1);
    const codes = [
      ...plannedHopRequests(positioned),
      ...remainingHopRequests(positioned),
    ].flatMap((request) => [request.fromBonusCode, request.toBonusCode]);
    expect(new Set(codes)).toEqual(new Set(["A", "B", "C", "D", "CURRENT_LOCATION"]));
  });
});

describe("directions cache hits", () => {
  const ab: HopRequest = {
    fromBonusCode: "A",
    toBonusCode: "B",
    startLatitude: 41.6881,
    startLongitude: -91.5656,
    endLatitude: 42.0347,
    endLongitude: -91.6623,
  };

  it("hits a legacy traffic-era row (durationTrafficInSeconds only)", async () => {
    seedRow(ab, {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            type: "RoutePath",
            distanceInMeters: 3218.68,
            durationTrafficInSeconds: 240,
          },
        },
      ],
    });
    expect(await routes.getHop(ab)).toEqual({
      fromBonusCode: "A",
      toBonusCode: "B",
      distanceMiles: 2,
      travelTimeMinutes: 4,
    });
    expect(fetchDirections()).not.toHaveBeenCalled();
  });

  it("hits the row it wrote after a no-traffic fetch", async () => {
    await routes.getHop(ab);
    await routes.getHop(ab);
    expect(fetchDirections()).toHaveBeenCalledTimes(1);
  });

  it("treats a Route Directions 1.0 row as a miss and replaces it", async () => {
    seedRow(ab, { routes: [{ summary: { travelTimeInSeconds: 1, lengthInMeters: 1 } }] });
    await routes.getHop(ab);
    await routes.getHop(ab);
    expect(fetchDirections()).toHaveBeenCalledTimes(1);
  });

  it("hits on the second lookup when an end coordinate has more than six decimals", async () => {
    const precise = { ...ab, endLatitude: 42.03471234, endLongitude: -91.66229876 };
    await routes.getHop(precise);
    await routes.getHop(precise);
    expect(fetchDirections()).toHaveBeenCalledTimes(1);
  });

  it("shares one Azure call between concurrent misses on the same pair", async () => {
    await Promise.all([routes.getHops([ab]), routes.getHops([ab])]);
    expect(fetchDirections()).toHaveBeenCalledTimes(1);
  });

  it("still returns the hop when the cache write fails", async () => {
    const create = fake.prisma.rallyDirectionsCache.create;
    fake.prisma.rallyDirectionsCache.create = async () => {
      throw new Error("database unavailable");
    };
    try {
      expect(await routes.getHop(ab)).toMatchObject({ fromBonusCode: "A" });
    } finally {
      fake.prisma.rallyDirectionsCache.create = create;
    }
  });

  it("does not re-call Azure for a pair it could not route (400)", async () => {
    fetchDirections().mockRejectedValue(new azure.AzureDirectionsError(400));
    expect(await routes.getHops([ab])).toEqual([]);
    expect(await routes.getHops([ab])).toEqual([]);
    expect(fetchDirections()).toHaveBeenCalledTimes(1);
  });

  it("retries transient Azure failures (503)", async () => {
    fetchDirections().mockRejectedValueOnce(new azure.AzureDirectionsError(503));
    expect(await routes.getHops([ab])).toEqual([]);
    expect(await routes.getHops([ab])).toHaveLength(1);
    expect(fetchDirections()).toHaveBeenCalledTimes(2);
  });
});

describe("GPS refresh end to end (client memory + server)", () => {
  const fetchHops = (requests: HopRequest[]) => routes.getHops(requests);
  const fetchGpsRefreshHops = (input: {
    live: HopRequest | null;
    cachedOnly: HopRequest[];
  }) => routes.getGpsRefreshHops(input.live, input.cachedOnly);

  async function pageLoad(memory: InstanceType<typeof HopMemory>, position: Position) {
    const start = ride();
    await memory.load(
      [...plannedHopRequests(start), ...remainingBonusHopRequests(start)],
      fetchHops,
    );
    const positioned = setPosition(start, position);
    await memory.loadGpsRefresh(remainingHopRequests(positioned), fetchGpsRefreshHops);
    return positioned;
  }

  it("each GPS refresh calls Azure exactly once, for current location -> next", async () => {
    const memory = new HopMemory();
    const loaded = await pageLoad(memory, gps1);
    expect(azureCalls()).toEqual(["A->B", "B->C", "C->D", "CURRENT_LOCATION->A"]);

    const findUnique = vi.spyOn(fake.prisma.rallyDirectionsCache, "findUnique");
    for (const position of [gps2, gps3]) {
      fetchDirections().mockClear();
      findUnique.mockClear();
      const moved = setPosition(loaded, position);
      const requests = remainingHopRequests(moved);
      await memory.loadGpsRefresh(requests, fetchGpsRefreshHops);

      expect(azureCalls()).toEqual(["CURRENT_LOCATION->A"]);
      // Bonus -> bonus came from memory: the server only looked up the GPS hop
      // (one read before the call, one inside the cache write).
      expect(findUnique).toHaveBeenCalledTimes(2);
      expect(memory.hopsFor(requests)).toHaveLength(4);
    }
  });

  it("after a browser reload (empty memory, warm SQL) bonus hops are SQL hits and GPS -> next is the one Azure call", async () => {
    await pageLoad(new HopMemory(), gps1);
    fetchDirections().mockClear();

    const memory = new HopMemory();
    const positioned = await pageLoad(memory, gps2);
    expect(azureCalls()).toEqual(["CURRENT_LOCATION->A"]);
    expect(memory.hopsFor(remainingHopRequests(positioned))).toHaveLength(4);
    expect(memory.hopsFor(plannedHopRequests(positioned))).toHaveLength(3);
  });

  it("a GPS refresh after a visit asks Azure only for current location -> new next", async () => {
    const memory = new HopMemory();
    const loaded = await pageLoad(memory, gps1);
    fetchDirections().mockClear();

    const visited = setPosition(setVisited(loaded, "A", true), gps2);
    await memory.loadGpsRefresh(remainingHopRequests(visited), fetchGpsRefreshHops);
    expect(azureCalls()).toEqual(["CURRENT_LOCATION->B"]);
  });

  it("a bonus hop that failed on load is not retried against Azure by a GPS refresh", async () => {
    fetchDirections().mockImplementation(async (request: HopRequest) => {
      if (request.fromBonusCode === "B") throw new azure.AzureDirectionsError(503);
      return azureRoute(16093.4, 600);
    });
    const memory = new HopMemory();
    const loaded = await pageLoad(memory, gps1);
    fetchDirections().mockClear();

    const requests = remainingHopRequests(setPosition(loaded, gps2));
    await memory.loadGpsRefresh(requests, fetchGpsRefreshHops);
    expect(azureCalls()).toEqual(["CURRENT_LOCATION->A"]);
    expect(memory.hopsFor(requests).map((hop) => hop.fromBonusCode)).toEqual([
      "CURRENT_LOCATION",
      "A",
      "C",
    ]);
  });
});

describe("deleteDirectionsCache", () => {
  it("deletes every cached row so the next lookup calls Azure", async () => {
    const requests = plannedHopRequests(ride());
    await routes.getHops(requests);
    fetchDirections().mockClear();

    expect(await routes.deleteDirectionsCache()).toBe(3);
    expect(fake.rows.size).toBe(0);
    await routes.getHops(requests);
    expect(azureCalls()).toEqual(["A->B", "B->C", "C->D"]);
  });

  it("lets an unroutable pair be tried again", async () => {
    const [ab] = plannedHopRequests(ride());
    fetchDirections().mockRejectedValueOnce(new azure.AzureDirectionsError(400));
    expect(await routes.getHops([ab])).toEqual([]);

    await routes.deleteDirectionsCache();
    expect(await routes.getHops([ab])).toHaveLength(1);
  });

  it("surfaces a database failure", async () => {
    vi.spyOn(fake.prisma.rallyDirectionsCache, "deleteMany").mockRejectedValueOnce(
      new Error("database unavailable"),
    );
    await expect(routes.deleteDirectionsCache()).rejects.toThrow("database unavailable");
  });

  it("refills the ride after a clear and keeps GPS refresh to one Azure call", async () => {
    const { clearCacheAndReloadHops } = await import("./cache-clear");
    const memory = new HopMemory();
    const loaded = setPosition(ride(), gps1);
    await memory.load(
      [...plannedHopRequests(loaded), ...remainingHopRequests(loaded)],
      routes.getHops,
    );
    fetchDirections().mockClear();
    fetchDirections().mockImplementation(async () => azureRoute(16093.4, 1200));

    const result = await clearCacheAndReloadHops({
      clearCache: routes.deleteDirectionsCache,
      memory,
      fetchHops: routes.getHops,
      currentSnapshot: () => loaded,
      onCleared: () => {},
    });
    expect(result).toEqual({ kind: "cleared", removed: 4, missing: 0 });
    expect(azureCalls()).toEqual(["A->B", "B->C", "C->D", "CURRENT_LOCATION->A"]);
    expect(
      memory.hopsFor(remainingHopRequests(loaded)).map((hop) => hop.travelTimeMinutes),
    ).toEqual([20, 20, 20, 20]);

    fetchDirections().mockClear();
    const requests = remainingHopRequests(setPosition(loaded, gps2));
    await memory.loadGpsRefresh(requests, ({ live, cachedOnly }) =>
      routes.getGpsRefreshHops(live, cachedOnly),
    );
    expect(azureCalls()).toEqual(["CURRENT_LOCATION->A"]);
    expect(memory.hopsFor(requests)).toHaveLength(4);
  });
});
