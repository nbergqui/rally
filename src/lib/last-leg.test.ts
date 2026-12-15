import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LAST_LEG_STORAGE_KEY,
  readLocalLastLeg,
  resolvePreferredLeg,
  writeLocalLastLeg,
} from "./last-leg";

function installMemoryStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
    clear: vi.fn(() => {
      store.clear();
    }),
  };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", { localStorage });
  return { store, localStorage };
}

describe("last-leg storage", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns null when window is unavailable (SSR)", () => {
    vi.stubGlobal("window", undefined);
    expect(readLocalLastLeg()).toBeNull();
    writeLocalLastLeg(3);
    expect(readLocalLastLeg()).toBeNull();
  });

  it("round-trips an integer leg", () => {
    writeLocalLastLeg(4);
    expect(readLocalLastLeg()).toBe(4);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      LAST_LEG_STORAGE_KEY,
      "4",
    );
  });

  it("rejects non-integer stored values", () => {
    localStorage.setItem(LAST_LEG_STORAGE_KEY, "3.5");
    expect(readLocalLastLeg()).toBeNull();
    localStorage.setItem(LAST_LEG_STORAGE_KEY, "abc");
    expect(readLocalLastLeg()).toBeNull();
    localStorage.setItem(LAST_LEG_STORAGE_KEY, "");
    expect(readLocalLastLeg()).toBeNull();
  });

  it("ignores non-integer writes", () => {
    writeLocalLastLeg(2.5);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(readLocalLastLeg()).toBeNull();
  });

  it("swallows localStorage read failures", () => {
    const { localStorage: storage } = installMemoryStorage();
    storage.getItem.mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readLocalLastLeg()).toBeNull();
  });

  it("swallows localStorage write failures", () => {
    const { localStorage: storage } = installMemoryStorage();
    storage.setItem.mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => writeLocalLastLeg(3)).not.toThrow();
  });
});

describe("resolvePreferredLeg", () => {
  const available = [1, 2, 3, 201] as const;

  it("lets a valid query leg win", () => {
    expect(
      resolvePreferredLeg({
        queryLeg: 2,
        storedLeg: 3,
        availableLegs: available,
      }),
    ).toBe(2);
  });

  it("falls through to default when query leg is invalid", () => {
    expect(
      resolvePreferredLeg({
        queryLeg: 99,
        storedLeg: 3,
        availableLegs: available,
      }),
    ).toBeNull();
  });

  it("restores a valid stored leg when query is absent", () => {
    expect(
      resolvePreferredLeg({
        queryLeg: null,
        storedLeg: 201,
        availableLegs: available,
      }),
    ).toBe(201);
  });

  it("falls through to default when storage is empty or invalid", () => {
    expect(
      resolvePreferredLeg({
        queryLeg: null,
        storedLeg: null,
        availableLegs: available,
      }),
    ).toBeNull();
    expect(
      resolvePreferredLeg({
        queryLeg: null,
        storedLeg: 99,
        availableLegs: available,
      }),
    ).toBeNull();
  });
});
