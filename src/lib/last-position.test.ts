import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LAST_POSITION_STORAGE_KEY,
  readLocalLastPosition,
  writeLocalLastPosition,
} from "./last-position";

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  vi.stubGlobal("window", { localStorage });
  vi.stubGlobal("localStorage", localStorage);
  return store;
}

describe("local last position", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns null when nothing is stored", () => {
    expect(readLocalLastPosition()).toBeNull();
  });

  it("writes one position and reads it back", () => {
    writeLocalLastPosition({ latitude: 41.1, longitude: -91.2 });
    expect(readLocalLastPosition()).toEqual({
      latitude: 41.1,
      longitude: -91.2,
    });
  });

  it("keeps only the most recent position (overwrites the same key)", () => {
    writeLocalLastPosition({ latitude: 40, longitude: -90 });
    writeLocalLastPosition({ latitude: 41.5, longitude: -91.5 });

    const raw = window.localStorage.getItem(LAST_POSITION_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!) as {
      latitude: number;
      longitude: number;
      updatedAt: string;
    };
    expect(parsed.latitude).toBe(41.5);
    expect(parsed.longitude).toBe(-91.5);
    expect(typeof parsed.updatedAt).toBe("string");
    expect(readLocalLastPosition()).toEqual({
      latitude: 41.5,
      longitude: -91.5,
    });
  });

  it("ignores corrupt or zero sentinel payloads", () => {
    window.localStorage.setItem(LAST_POSITION_STORAGE_KEY, "{not-json");
    expect(readLocalLastPosition()).toBeNull();

    window.localStorage.setItem(
      LAST_POSITION_STORAGE_KEY,
      JSON.stringify({ latitude: 0, longitude: 0, updatedAt: "2026-01-01" }),
    );
    expect(readLocalLastPosition()).toBeNull();

    window.localStorage.setItem(
      LAST_POSITION_STORAGE_KEY,
      JSON.stringify({ latitude: "x", longitude: -91 }),
    );
    expect(readLocalLastPosition()).toBeNull();
  });
});
