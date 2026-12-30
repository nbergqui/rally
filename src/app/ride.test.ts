import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bonus, OpsStop, Snapshot, StopType } from "../lib/snapshot";
import { MissingHopWarning, Ride } from "./ride";

vi.mock("../lib/actions", () => ({}));

function bonus(code: string, ordinal: number, overrides: Partial<Bonus> = {}): Bonus {
  return {
    BonusID: ordinal + 100,
    BonusCode: code,
    BonusName: `Bonus ${code}`,
    Points: 100,
    Latitude: 41.1,
    Longitude: -91.1,
    AvailableHours: null,
    Description: null,
    Leg: 3,
    Ordinal: ordinal,
    Include: true,
    Visited: false,
    LayoverMinutes: 0,
    ...overrides,
  };
}

function stop(type: StopType, ordinal = 0, overrides: Partial<OpsStop> = {}): OpsStop {
  return {
    StopId: ordinal + 100,
    Leg: 3,
    StopType: type,
    Ordinal: ordinal,
    DwellMinutes: 0,
    Visited: false,
    ScheduledMinutes: null,
    ...overrides,
  };
}

function render(overrides: Partial<Snapshot> = {}): string {
  const initial: Snapshot = {
    bonuses: [bonus("A", 10), bonus("B", 20)],
    stops: [],
    legs: [
      {
        LegId: 3,
        Leg: 3,
        StartTime: "2026-12-08T15:00:00.000Z",
        CheckpointTime: "2026-12-10T15:00:00.000Z",
      },
    ],
    activeLeg: 3,
    hops: [],
    position: null,
    remainingHops: [],
    ...overrides,
  };
  return renderToStaticMarkup(createElement(Ride, { initial }));
}

function expanded(html: string): string[] {
  return [...html.matchAll(/<details\b([^>]*)>\s*<summary\b[^>]*>([\s\S]*?)<\/summary>/g)]
    .filter((match) => /\bopen(?:=|\s|$)/.test(match[1]))
    .map((match) => match[2].replace(/<[^>]*>/g, ""));
}

describe("initial Ride card expansion", () => {
  it.each<StopType>(["gas", "meal", "rest"])(
    "expands the first upcoming bonus when a %s card is first",
    (type) => {
      const html = render({ stops: [stop(type)] });
      expect(html).toMatch(new RegExp(`<details[^>]*data-stop-type="${type}"`));
      const open = expanded(html);
      expect(open).toHaveLength(1);
      expect(open[0]).toMatch(/^A \|/);
    },
  );

  it.each<StopType>(["gas", "meal", "rest"])(
    "skips visited and excluded bonuses after a %s card",
    (type) => {
      const html = render({
        stops: [stop(type)],
        bonuses: [
          bonus("C", 30),
          bonus("B", 20),
          bonus("EXCLUDED", 2, { Include: false }),
          bonus("VISITED", 1, { Visited: true }),
        ],
      });
      const open = expanded(html);
      expect(open).toHaveLength(1);
      expect(open[0]).toMatch(/^B \|/);
    },
  );

  it("expands the first upcoming bonus when it is the first card", () => {
    const open = expanded(render());
    expect(open).toHaveLength(1);
    expect(open[0]).toMatch(/^A \|/);
  });

  it("skips multiple operational stops before the first upcoming bonus", () => {
    const open = expanded(
      render({ stops: [stop("gas", 0), stop("meal", 1), stop("rest", 2)] }),
    );
    expect(open).toHaveLength(1);
    expect(open[0]).toMatch(/^A \|/);
  });

  it("leaves cards collapsed when there are no upcoming bonuses", () => {
    expect(
      expanded(
        render({
          bonuses: [
            bonus("A", 10, { Visited: true }),
            bonus("B", 20, { Include: false }),
          ],
          stops: [stop("gas", 0), stop("meal", 1), stop("rest", 2)],
        }),
      ),
    ).toEqual([]);
    expect(expanded(render({ bonuses: [], stops: [] }))).toEqual([]);
  });
});

describe("included bonus reordering", () => {
  it("enables Down on the first bonus and Up on the next bonus", () => {
    const html = render({
      bonuses: [bonus("START", 1), bonus("MID", 10), bonus("END", 999)],
    });
    expect(html).toContain(">Down</button>");
    const firstCard = html.split("MID |")[0];
    expect(firstCard).toMatch(/<button[^>]*>Down<\/button>/);
    expect(firstCard).not.toMatch(/<button[^>]*disabled=""[^>]*>Down<\/button>/);
    const midCard = html.split("MID |")[1].split("END |")[0];
    expect(midCard).toMatch(/<button[^>]*>Up<\/button>/);
    expect(midCard).not.toMatch(/<button[^>]*disabled=""[^>]*>Up<\/button>/);
  });
});

describe("Ride checklist", () => {
  it("renders no global checklist or open visit modal initially", () => {
    const html = render({ stops: [stop("gas", 0)] });
    expect(html).not.toContain("Clear Checklist");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("<dialog");
    expect(html).toContain(">Visit</button>");
  });
});

describe("collapsible ride lists", () => {
  it.each(["Visited", "Available"])("renders %s collapsed by default", (name) => {
    const html = render({
      bonuses: [
        bonus("A", 10),
        bonus("B", 20, { Visited: true }),
        bonus("C", 30, { Include: false }),
      ],
    });
    const sections = [
      ...html.matchAll(/<details\b([^>]*)>\s*<summary\b[^>]*><h2\b[^>]*>([\s\S]*?)<\/h2>/g),
    ];
    const section = sections.find((match) =>
      match[2].replace(/<[^>]*>/g, "").startsWith(name),
    );
    expect(section).toBeDefined();
    expect(section![1]).not.toMatch(/\bopen(?:=|\s|$)/);
  });
});

describe("missing travel time warning", () => {
  const hop = (fromBonusCode: string, toBonusCode: string) => ({
    fromBonusCode,
    toBonusCode,
    startLatitude: 41,
    startLongitude: -91,
    endLatitude: 42,
    endLongitude: -92,
  });

  it("is absent while the initial hops are loading", () => {
    expect(render()).not.toContain("Missing travel time");
    expect(renderToStaticMarkup(createElement(MissingHopWarning, { hops: [] }))).toBe("");
  });

  it("names the missing hops", () => {
    const html = renderToStaticMarkup(
      createElement(MissingHopWarning, {
        hops: [hop("CURRENT_LOCATION", "A"), hop("A", "B"), hop("B", "C"), hop("C", "D")],
      }),
    );
    expect(html).toContain("Missing travel time:");
    expect(html).toContain("GPS → A, A → B, B → C and 1 more.");
  });
});

describe("directions cache clear", () => {
  it("renders the clear button after the other bottom controls, unconfirmed", () => {
    const html = render();
    const button = html.indexOf(">Clear directions cache</button>");
    expect(button).toBeGreaterThan(html.indexOf("Change leg"));
    expect(html.indexOf("Change leg")).toBeGreaterThan(html.indexOf("Auto-refresh GPS"));
    expect(html).not.toContain("Yes, clear cache");
  });
});
