import { LAST_POSITION_STORAGE_KEY } from "./last-position";
import {
  MAX_QUEUED_POSITIONS,
  POSITION_FLUSH_BATCH_SIZE,
  positionFixSchema,
  type PositionFix,
} from "./position-fix";
import type { Position } from "./snapshot";

export const POSITION_QUEUE_STORAGE_KEY = "rally.positionQueue";

type Sender = (fixes: PositionFix[]) => Promise<unknown>;

// Used only when localStorage itself is unavailable or cannot store even one fix.
let memoryQueue: PositionFix[] | null = null;
let activeFlush: Promise<boolean> | null = null;
let reconnectDuringFlush = false;
let syncFailed = false;
let lastCapturedAt = 0;
let counter = 0;
const listeners = new Set<() => void>();

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function notifyPositionQueue() {
  for (const listener of listeners) listener();
}

const notify = notifyPositionQueue;

export function readPositionQueue(): PositionFix[] {
  if (typeof window === "undefined") return [];
  if (memoryQueue) return memoryQueue.slice();
  try {
    const raw = window.localStorage.getItem(POSITION_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const queue: PositionFix[] = [];
    for (const item of parsed) {
      const result = positionFixSchema.safeParse(item);
      if (result.success) queue.push(result.data);
    }
    return queue;
  } catch {
    return [];
  }
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, code } = error as { name?: string; code?: number };
  return (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    code === 22 ||
    code === 1014
  );
}

function writeQueue(queue: PositionFix[]) {
  let next =
    queue.length > MAX_QUEUED_POSITIONS
      ? queue.slice(queue.length - MAX_QUEUED_POSITIONS)
      : queue;
  while (true) {
    try {
      if (next.length === 0) {
        window.localStorage.removeItem(POSITION_QUEUE_STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          POSITION_QUEUE_STORAGE_KEY,
          JSON.stringify(next),
        );
      }
      memoryQueue = null;
      break;
    } catch (error) {
      if (isQuotaError(error) && next.length > 1) {
        // Free space by dropping the oldest fixes, keeping the newest.
        const drop = Math.max(1, Math.ceil(next.length / 10));
        next = next.slice(drop);
        continue;
      }
      memoryQueue = next.slice();
      break;
    }
  }
  notify();
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  counter += 1;
  return `${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2)}`;
}

/** Store a successful fix before attempting to send it. */
export function enqueuePosition(position: Position): PositionFix | null {
  if (typeof window === "undefined") return null;
  const queue = readPositionQueue();

  let captured = Date.now();
  let previous = lastCapturedAt;
  try {
    const raw = window.localStorage.getItem(LAST_POSITION_STORAGE_KEY);
    if (raw) {
      const stored = Date.parse((JSON.parse(raw) as { updatedAt?: string }).updatedAt ?? "");
      if (Number.isFinite(stored)) previous = Math.max(previous, stored);
    }
  } catch {
    // Use the in-memory timestamp.
  }
  for (const item of queue) {
    previous = Math.max(previous, Date.parse(item.capturedAt));
  }
  // Distinct fixes must remain distinct even when recorded in the same
  // millisecond. A clock corrected far backward keeps its corrected time.
  if (captured <= previous && previous - captured < 1000) {
    captured = previous + 1;
  }

  const result = positionFixSchema.safeParse({
    id: newId(),
    latitude: position.latitude,
    longitude: position.longitude,
    capturedAt: new Date(captured).toISOString(),
  });
  if (!result.success) return null;
  lastCapturedAt = captured;
  writeQueue([...queue, result.data]);
  return result.data;
}

async function drain(send: Sender): Promise<boolean> {
  while (true) {
    const queue = readPositionQueue();
    if (queue.length === 0) {
      syncFailed = false;
      notify();
      return true;
    }
    if (isOffline()) {
      syncFailed = true;
      notify();
      return false;
    }
    const batch = queue.slice(0, POSITION_FLUSH_BATCH_SIZE);
    reconnectDuringFlush = false;
    try {
      await send(batch);
    } catch {
      syncFailed = true;
      notify();
      if (reconnectDuringFlush && !isOffline()) {
        reconnectDuringFlush = false;
        continue;
      }
      return false;
    }
    const sent = new Set(batch.map((fix) => fix.id));
    // Re-read so fixes recorded while the request was in flight are retained.
    writeQueue(readPositionQueue().filter((fix) => !sent.has(fix.id)));
  }
}

/**
 * Send queued fixes oldest first. Resolves true when the queue is empty.
 * Failed batches stay stored and are retried later.
 */
export function flushPositionQueue(
  send: Sender,
  { reconnect = false }: { reconnect?: boolean } = {},
): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(true);
  if (activeFlush) {
    if (reconnect) reconnectDuringFlush = true;
    return activeFlush;
  }

  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  activeFlush = promise;

  const run = async () => {
    const locks =
      typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (locks?.request) {
      return await locks.request("rally.positionQueue", () => drain(send));
    }
    return drain(send);
  };

  void run()
    .catch(() => {
      syncFailed = true;
      notify();
      return false;
    })
    .then((ok) => {
      // A fix may have been recorded after the last read, while releasing
      // the cross-tab lock.
      if (ok && readPositionQueue().length > 0 && !isOffline()) {
        activeFlush = null;
        void flushPositionQueue(send).then(resolve);
        return;
      }
      if (!ok && reconnectDuringFlush && !isOffline()) {
        reconnectDuringFlush = false;
        activeFlush = null;
        void flushPositionQueue(send).then(resolve);
        return;
      }
      activeFlush = null;
      resolve(ok);
    });

  return promise;
}

export function pendingPositionCount(): number {
  const count = readPositionQueue().length;
  return count > 0 && (syncFailed || isOffline()) ? count : 0;
}

export function subscribePositionQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
