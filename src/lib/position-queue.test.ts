import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_QUEUED_POSITIONS, type PositionFix } from "./position-fix";

type QueueModule = typeof import("./position-queue");

let queue: QueueModule;
let store: Map<string, string>;
let nav: { onLine: boolean };
let quota = Infinity;

async function reload(): Promise<QueueModule> {
  vi.resetModules();
  return import("./position-queue");
}

function add(index: number): PositionFix {
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 28, 4, 0, 0) + index * 60_000));
  const fix = queue.enqueuePosition({
    latitude: 40 + index / 1000,
    longitude: -75,
  });
  if (!fix) throw new Error("fix was not queued");
  return fix;
}

beforeEach(async () => {
  vi.useFakeTimers();
  store = new Map();
  nav = { onLine: true };
  quota = Infinity;
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > quota) {
        const error = new Error("quota");
        error.name = "QuotaExceededError";
        throw error;
      }
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  vi.stubGlobal("window", { localStorage });
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("navigator", nav);
  queue = await reload();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("position queue", () => {
  it("stores offline fixes across a reload and flushes them in order", async () => {
    nav.onLine = false;
    const fixes = [add(0), add(1), add(2)];
    const send = vi.fn(async () => {});

    expect(await queue.flushPositionQueue(send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(queue.pendingPositionCount()).toBe(3);

    queue = await reload();
    expect(queue.readPositionQueue()).toEqual(fixes);

    nav.onLine = true;
    expect(await queue.flushPositionQueue(send, { reconnect: true })).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(fixes);
    expect(queue.readPositionQueue()).toEqual([]);
    expect(store.has(queue.POSITION_QUEUE_STORAGE_KEY)).toBe(false);
  });

  it("sends batches sequentially and stops at a failed batch", async () => {
    const fixes = Array.from({ length: 120 }, (_, i) => add(i));
    const received: PositionFix[] = [];
    let calls = 0;
    const send = vi.fn(async (batch: PositionFix[]) => {
      calls += 1;
      if (calls === 2) throw new Error("network");
      received.push(...batch);
    });

    expect(await queue.flushPositionQueue(send)).toBe(false);
    expect(received).toEqual(fixes.slice(0, 50));
    expect(queue.readPositionQueue()).toEqual(fixes.slice(50));

    expect(await queue.flushPositionQueue(send)).toBe(true);
    expect(received).toEqual(fixes);
    expect(send.mock.calls.map(([batch]) => batch.length)).toEqual([
      50, 50, 50, 20,
    ]);
    expect(queue.readPositionQueue()).toEqual([]);
  });

  it("retries the same fix after a lost response", async () => {
    const first = add(0);
    const send = vi
      .fn<(batch: PositionFix[]) => Promise<void>>()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValueOnce(undefined);

    expect(await queue.flushPositionQueue(send)).toBe(false);
    expect(queue.readPositionQueue()).toEqual([first]);
    expect(await queue.flushPositionQueue(send)).toBe(true);
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
  });

  it("retains and sends fixes added during a flush without overlapping requests", async () => {
    const first = add(0);
    let release!: () => void;
    const batches: PositionFix[][] = [];
    const send = vi.fn(async (batch: PositionFix[]) => {
      batches.push(batch);
      if (batches.length === 1) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
    });

    const flush = queue.flushPositionQueue(send);
    const second = add(1);
    const joined = queue.flushPositionQueue(send);
    expect(joined).toBe(flush);
    release();
    expect(await flush).toBe(true);

    expect(batches).toEqual([[first], [second]]);
    expect(queue.readPositionQueue()).toEqual([]);
  });

  it("retries when reconnection occurs during a failing request", async () => {
    const first = add(0);
    let fail!: () => void;
    let calls = 0;
    const send = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        await new Promise<void>((_, reject) => {
          fail = () => reject(new Error("network"));
        });
      }
    });

    const flush = queue.flushPositionQueue(send);
    void queue.flushPositionQueue(send, { reconnect: true });
    fail();
    expect(await flush).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith([first]);
  });

  it("keeps separate fixes recorded at the same place and time", () => {
    vi.setSystemTime(new Date("2026-12-28T04:00:00.000Z"));
    const position = { latitude: 40, longitude: -75 };
    const a = queue.enqueuePosition(position)!;
    const b = queue.enqueuePosition(position)!;
    expect(a.id).not.toBe(b.id);
    expect(a.capturedAt).not.toBe(b.capturedAt);
    expect(queue.readPositionQueue()).toHaveLength(2);
  });

  it("drops the oldest fixes when the queue reaches its limit", () => {
    const seed = add(0);
    const seeded = Array.from({ length: MAX_QUEUED_POSITIONS }, (_, n) => ({
      ...seed,
      id: `seed-${n}`,
    }));
    store.set(queue.POSITION_QUEUE_STORAGE_KEY, JSON.stringify(seeded));
    const newest = add(1);
    const stored = queue.readPositionQueue();
    expect(stored).toHaveLength(MAX_QUEUED_POSITIONS);
    expect(stored[0].id).toBe("seed-1");
    expect(stored[stored.length - 1]).toEqual(newest);
  });

  it("drops older fixes when browser storage is full", () => {
    add(0);
    add(1);
    quota = store.get(queue.POSITION_QUEUE_STORAGE_KEY)!.length;
    const newest = add(2);
    const stored = queue.readPositionQueue();
    expect(stored[stored.length - 1]).toEqual(newest);
    expect(stored.length).toBeLessThanOrEqual(2);
  });

  it("still sends fixes when localStorage is unavailable", async () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("unavailable");
      },
    });
    const fix = add(0);
    const send = vi.fn(async () => {});
    expect(await queue.flushPositionQueue(send)).toBe(true);
    expect(send).toHaveBeenCalledWith([fix]);
    expect(queue.readPositionQueue()).toEqual([]);
  });

  it("ignores corrupt stored data", () => {
    store.set(queue.POSITION_QUEUE_STORAGE_KEY, "{bad");
    expect(queue.readPositionQueue()).toEqual([]);
    const fix = add(0);
    store.set(
      queue.POSITION_QUEUE_STORAGE_KEY,
      JSON.stringify([{ invalid: true }, fix]),
    );
    expect(queue.readPositionQueue()).toEqual([fix]);
  });
});
