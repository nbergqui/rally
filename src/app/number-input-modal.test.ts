import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClockField, NumberField, NumberInputModal } from "./number-input-modal";

describe("shared number input", () => {
  it("renders a tap target instead of a numeric text box", () => {
    const html = renderToStaticMarkup(
      createElement(NumberField, {
        label: "Miles to empty",
        value: 250,
        min: 1,
        onConfirm: () => {},
      }),
    );
    expect(html).toContain(">250</button>");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('type="number"');
    expect(html).not.toContain("<dialog");
  });

  it("renders a clock tap target", () => {
    const html = renderToStaticMarkup(
      createElement(ClockField, {
        label: "Time",
        value: 12 * 60,
        onConfirm: () => {},
      }),
    );
    expect(html).toContain(">12:00 PM</button>");
    expect(html).not.toContain('type="time"');
  });

  it("opens with a keypad field, Clear, Cancel, and Done", () => {
    const html = renderToStaticMarkup(
      createElement(NumberInputModal, {
        title: "Dwell",
        mode: "integer",
        value: 45,
        min: 0,
        onDone: () => {},
        onCancel: () => {},
      }),
    );
    expect(html).toContain("Dwell");
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('value="45"');
    expect(html).toContain(">Clear</button>");
    expect(html).toContain(">Cancel</button>");
    expect(html).toContain(">Done</button>");
    expect(html).toContain('class="number-input-modal"');
  });
});
