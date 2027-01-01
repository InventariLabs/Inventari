/** What the contrast rule reads the palettes from and how it reports a text. */
import { afterEach, describe, expect, it } from "vitest";

import {
  contrastFaults,
  lightPalettes,
  measureContrast,
} from "./screen-contrast.mjs";
import { faultKey } from "./screen-layout.mjs";

const finding = (palette, over = {}) => ({
  element: 'span "Price"',
  palette,
  text: "#0d9488",
  background: "#ffffff",
  ratio: 3.74,
  needed: "4.5:1",
  ...over,
});

describe("lightPalettes", () => {
  it("keeps the profiles that ship colours", () => {
    const theme = { "--color-primary-700": "15 118 110" };

    expect(
      lightPalettes([
        { id: "warehouse", theme },
        { id: "plain", theme: {} },
        { id: "bare" },
      ]),
    ).toEqual([["warehouse", theme]]);
  });

  it("refuses to measure nothing", () => {
    expect(() => lightPalettes([{ id: "plain", theme: {} }])).toThrow(
      "no profile ships a palette",
    );
  });
});

describe("contrastFaults", () => {
  it("reports a text once, with every palette it fails in", () => {
    const [fault, ...rest] = contrastFaults([
      finding("warehouse"),
      finding("home", { ratio: 3.77 }),
    ]);

    expect(rest).toEqual([]);
    expect(faultKey("/sales", 390, fault)).toBe(
      '/sales @390: contrast: span "Price"',
    );
    expect(fault.detail).toBe(
      "warehouse: #0d9488 on #ffffff is 3.74:1, needs 4.5:1; " +
        "home: #0d9488 on #ffffff is 3.77:1, needs 4.5:1",
    );
  });

  it("reports a text axe could not judge as a fault of its own kind", () => {
    const [measured, unmeasured] = contrastFaults([
      finding("warehouse"),
      { element: 'span "Price"', palette: "home", undecided: "bgOverlap" },
      { element: 'span "Price"', palette: "home", undecided: "bgOverlap" },
    ]);

    expect(measured.kind).toBe("contrast");
    expect(unmeasured).toEqual({
      kind: "unmeasured",
      elements: ['span "Price"'],
      detail: "home: axe could not decide (bgOverlap)",
    });
  });

  it("keeps two texts apart", () => {
    expect(
      contrastFaults([
        finding("warehouse"),
        finding("warehouse", { element: 'a "More"' }),
      ]),
    ).toHaveLength(2);
  });
});

describe("measureContrast", () => {
  const { scrollTo, scrollIntoView } = Element.prototype;

  afterEach(() => {
    Object.assign(Element.prototype, { scrollTo, scrollIntoView });
    delete window.axe;
    document.body.innerHTML = "";
  });

  /**
   * A name in a track scrolled sideways, which axe cannot decide until the
   * track is at its start.
   */
  const scrolledTrack = (style) => {
    document.body.innerHTML = `<div><div style="${style}">Drill</div></div>`;
    const track = document.body.firstElementChild;
    const name = track.firstElementChild;
    Object.defineProperty(track, "scrollLeft", {
      writable: true,
      value: 300,
    });
    Element.prototype.scrollIntoView = () => {};
    Element.prototype.scrollTo = function ({ left }) {
      if (this === track) track.scrollLeft = left;
    };
    const undecided = {
      element: name,
      none: [],
      any: [{ data: { messageKey: "elmPartiallyObscuring" } }],
    };
    window.axe = {
      _audit: { checks: { "color-contrast": { options: {} } } },
      configure: () => {},
      run: async () => ({
        violations: [],
        incomplete:
          track.scrollLeft === 0 ? [] : [{ nodes: [{ ...undecided }] }],
      }),
    };
    return track;
  };
  const page = { evaluate: async (run, argument) => run(argument) };
  const palettes = [["warehouse", {}]];

  it("reads a text on a column that stays put with its track at the start", async () => {
    const track = scrolledTrack("position: sticky; left: 0px");

    expect(await measureContrast(page, palettes)).toEqual([]);
    expect(track.scrollLeft).toBe(300);
  });

  it("leaves a text that would scroll away with its track undecided", async () => {
    scrolledTrack("");

    const faults = await measureContrast(page, palettes);

    expect(faults.map(({ kind }) => kind)).toEqual(["unmeasured"]);
  });
});
