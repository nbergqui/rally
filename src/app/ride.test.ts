import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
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

function rideListSections(html: string) {
  return [
    ...html.matchAll(
      /<details\b([^>]*)>\s*<summary\b[^>]*><h2\b[^>]*>([\s\S]*?)<\/h2>/g,
    ),
  ].map((match) => ({
    attrs: match[1],
    title: match[2].replace(/<[^>]*>/g, "").trim(),
    index: match.index ?? 0,
  }));
}

function sectionBody(html: string, title: string): string {
  const sections = rideListSections(html);
  const start = sections.find((section) => section.title.startsWith(title));
  expect(start).toBeDefined();
  const next = sections.find((section) => section.index > start!.index);
  return html.slice(start!.index, next?.index ?? html.length);
}

describe("collapsible ride lists", () => {
  it.each(["Visited", "Available", "Stops", "Admin"])(
    "renders %s collapsed by default",
    (name) => {
      const html = render({
        bonuses: [
          bonus("A", 10),
          bonus("B", 20, { Visited: true }),
          bonus("C", 30, { Include: false }),
        ],
      });
      const section = rideListSections(html).find((item) =>
        item.title.startsWith(name),
      );
      expect(section).toBeDefined();
      expect(section!.attrs).not.toMatch(/\bopen(?:=|\s|$)/);
    },
  );

  it("groups stop controls under Stops and ride settings under Admin", () => {
    const html = render({
      bonuses: [
        bonus("A", 10),
        bonus("B", 20, { Visited: true }),
        bonus("C", 30, { Include: false }),
      ],
    });
    const titles = rideListSections(html).map((section) => section.title);
    expect(titles).toEqual([
      "Visited: 1",
      "Available: 1",
      "Stops",
      "Admin",
    ]);

    const stops = sectionBody(html, "Stops");
    expect(stops).toContain("Miles to empty");
    expect(stops).toContain(">Recalculate all</button>");
    expect(stops).toContain(">Hide stops</button>");
    expect(stops).toContain(">Add meal stop</button>");
    expect(stops).toContain(">Add rest stop</button>");
    expect(stops).not.toContain("Auto-refresh GPS");
    expect(stops).not.toContain("Change leg");
    expect(stops).not.toContain("Clear directions cache");

    const admin = sectionBody(html, "Admin");
    expect(admin).toContain("Auto-refresh GPS");
    expect(admin).toContain("Gas miles to empty");
    expect(admin).toContain("Gas dwell (minutes)");
    expect(admin).toContain("Meal time");
    expect(admin).toContain("Meal dwell (minutes)");
    expect(admin).toContain("Rest time");
    expect(admin).toContain("Rest dwell (minutes)");
    expect(admin).toContain("Bonus layover (minutes)");
    expect(admin).toContain("Change leg");
    expect(admin).toContain(">Clear directions cache</button>");
    expect(admin).not.toContain("Miles to empty");
    expect(admin).not.toContain(">Recalculate all</button>");
    expect(admin).not.toContain(">Hide stops</button>");
    expect(admin).not.toContain(">Add meal stop</button>");
    expect(admin).not.toContain(">Add rest stop</button>");
  });
});

describe("add meal or rest stop", () => {
  it("places the add controls under Stops", () => {
    const html = render();
    expect(html.indexOf(">Add meal stop</button>")).toBeGreaterThan(
      html.indexOf(">Stops</h2>"),
    );
    expect(html.indexOf(">Add rest stop</button>")).toBeGreaterThan(
      html.indexOf(">Add meal stop</button>"),
    );
    expect(html.indexOf(">Admin</h2>")).toBeGreaterThan(
      html.indexOf(">Add rest stop</button>"),
    );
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

describe("offline saved ride", () => {
  it("shows saved hops on the glance without waiting for a fetch", () => {
    const html = render({
      hops: [
        {
          fromBonusCode: "A",
          toBonusCode: "B",
          distanceMiles: 10,
          travelTimeMinutes: 15,
        },
      ],
      remainingHops: [
        {
          fromBonusCode: "CURRENT_LOCATION",
          toBonusCode: "A",
          distanceMiles: 4,
          travelTimeMinutes: 8,
        },
        {
          fromBonusCode: "A",
          toBonusCode: "B",
          distanceMiles: 10,
          travelTimeMinutes: 15,
        },
      ],
      position: { latitude: 41.05, longitude: -91.05 },
    });
    expect(html).not.toContain("R | …");
    expect(html).toContain("R |");
  });
});

describe("number input fields", () => {
  it("replaces numeric text boxes with tap-to-open fields", () => {
    const html = render({
      stops: [
        stop("gas", 0, { DwellMinutes: 10 }),
        stop("meal", 1, { DwellMinutes: 45, ScheduledMinutes: 12 * 60 }),
        stop("rest", 2, { DwellMinutes: 360, ScheduledMinutes: 22 * 60 + 30 }),
      ],
    });
    expect(html).not.toContain('type="number"');
    expect(html).toContain("Miles to empty");
    expect(html).toContain("Gas miles to empty");
    expect(html).toContain(">250</button>");
    expect(html).toContain(">10</button>");
    expect(html).toContain(">45</button>");
    expect(html).toContain(">360</button>");
    expect(html).toContain(">12:00 PM</button>");
    expect(html).toContain(">10:30 PM</button>");
    expect(html).toContain("Every 5 minutes");
    expect(html).not.toContain("Every 5 minutes</option>");
  });
});

describe("configurable ride defaults", () => {
  it("shows custom settings and uses gas miles for the Stops field", () => {
    const html = render({
      settings: {
        gasMilesToEmpty: 180,
        gasDwellMinutes: 12,
        mealScheduledMinutes: 13 * 60,
        mealDwellMinutes: 30,
        restScheduledMinutes: 21 * 60,
        restDwellMinutes: 300,
        bonusLayoverMinutes: 8,
        gpsRefreshMinutes: 10,
      },
    });
    expect(html).toContain(">180</button>");
    expect(html).toContain(">12</button>");
    expect(html).toContain(">30</button>");
    expect(html).toContain(">300</button>");
    expect(html).toContain(">8</button>");
    expect(html).toContain(">1:00 PM</button>");
    expect(html).toContain(">9:00 PM</button>");
    expect(html).toContain("Every 10 minutes");
  });
});

describe("available hours warning", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function renderHours(nowIso: string, hours: Partial<Bonus>[]): string {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(nowIso));
    return render({
      bonuses: [
        bonus("OPEN", 10, {
          AvailableHours: "24 Hours",
          Description: "Always open",
          Latitude: 40.7128,
          Longitude: -74.006,
          ...hours[0],
        }),
        bonus("SHUT", 20, {
          AvailableHours: "0900-1700",
          Description: "Daytime museum",
          Latitude: 40.7128,
          Longitude: -74.006,
          ...hours[1],
        }),
        bonus("TEXT", 30, {
          AvailableHours: "Daylight",
          Description: "Daylight only",
          Latitude: 40.7128,
          Longitude: -74.006,
          ...hours[2],
        }),
      ],
      hops: [
        {
          fromBonusCode: "OPEN",
          toBonusCode: "SHUT",
          distanceMiles: 10,
          travelTimeMinutes: 15,
        },
        {
          fromBonusCode: "SHUT",
          toBonusCode: "TEXT",
          distanceMiles: 10,
          travelTimeMinutes: 15,
        },
      ],
    });
  }

  it("flags a parsed closed stop and leaves open and unparsed hours alone", () => {
    // 6:30 PM ET: 0900-1700 is closed; 24 Hours and Daylight are not flagged.
    const html = renderHours("2026-12-30T23:30:00.000Z", [{}, {}, {}]);
    const openCard = html.split("SHUT |")[0];
    const shutCard = html.split("SHUT |")[1].split("TEXT |")[0];
    const textCard = html.split("TEXT |")[1];
    expect(openCard).not.toContain("Looks closed");
    expect(shutCard).toContain("Looks closed");
    expect(textCard).not.toContain("Looks closed");
    expect(openCard).toContain(">Visit</button>");
    expect(shutCard).toContain(">Remove</button>");
    expect(html).toContain("Maps");
  });

  it("does not flag a daytime stop during open hours", () => {
    const html = renderHours("2026-12-30T18:00:00.000Z", [{}, {}, {}]);
    expect(html).not.toContain("Looks closed");
  });

  it("flags a closed available stop without hiding Add", () => {
    const html = renderHours("2026-12-30T23:30:00.000Z", [
      {},
      { Include: false },
      {},
    ]);
    const available = html.split("Available:")[1] ?? "";
    expect(available).toContain("SHUT |");
    expect(available).toContain("Looks closed");
    expect(available).toContain(">Add</button>");
  });
});

describe("directions cache clear", () => {
  it("renders the clear button after the other bottom controls, unconfirmed", () => {
    const html = render();
    const button = html.indexOf(">Clear directions cache</button>");
    expect(button).toBeGreaterThan(html.indexOf("Change leg"));
    expect(html.indexOf("Change leg")).toBeGreaterThan(html.indexOf("Auto-refresh GPS"));
    expect(html.indexOf("Auto-refresh GPS")).toBeGreaterThan(html.indexOf(">Admin</h2>"));
    expect(html.indexOf(">Admin</h2>")).toBeGreaterThan(html.indexOf(">Stops</h2>"));
    expect(html).not.toContain("Yes, clear cache");
  });
});
