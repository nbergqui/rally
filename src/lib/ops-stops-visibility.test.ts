import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OPS_STOPS_VISIBLE_STORAGE_KEY,
  readLocalOpsStopsVisible,
  writeLocalOpsStopsVisible,
} from "./ops-stops-visibility";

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

describe("ops stops visibility preference", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to visible when unset or on SSR", () => {
    expect(readLocalOpsStopsVisible()).toBe(true);
    vi.stubGlobal("window", undefined);
    expect(readLocalOpsStopsVisible()).toBe(true);
  });

  it("round-trips hide and show", () => {
    writeLocalOpsStopsVisible(false);
    expect(readLocalOpsStopsVisible()).toBe(false);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      OPS_STOPS_VISIBLE_STORAGE_KEY,
      "0",
    );
    writeLocalOpsStopsVisible(true);
    expect(readLocalOpsStopsVisible()).toBe(true);
  });
});
