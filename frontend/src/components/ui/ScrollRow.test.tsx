import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScrollRow } from "./ScrollRow";

/**
 * jsdom lays nothing out and holds no scroll position, so both are stated: a
 * track 390px wide, entries placed by their `data-left`, and a scrollLeft
 * that keeps what is written to it.
 */
beforeEach(() => {
  const scrolled = new WeakMap<Element, number>();
  Object.defineProperty(HTMLElement.prototype, "scrollLeft", {
    configurable: true,
    get(this: HTMLElement) {
      return scrolled.get(this) ?? 0;
    },
    set(this: HTMLElement, value: number) {
      scrolled.set(this, value);
    },
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return new DOMRect(
        Number(this.dataset.left ?? 0),
        0,
        Number(this.dataset.width ?? 390),
        32,
      );
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { scrollLeft?: number }).scrollLeft;
});

const row = (currentAt: number, label = "Waste") => (
  <ScrollRow data-testid="track">
    <a href="#overview" data-left="0" data-width="100">
      Overview
    </a>
    <a href="#waste" data-left={currentAt} data-width="100" aria-current="page">
      {label}
    </a>
  </ScrollRow>
);

describe("ScrollRow", () => {
  it("brings the entry for the current page into view", () => {
    render(row(350));

    // 450 is the entry's right edge; 56 more keeps it clear of the arrow.
    expect(screen.getByTestId("track").scrollLeft).toBe(116);
  });

  it("brings the filter in force into view, which is no page", () => {
    render(
      <ScrollRow data-testid="track">
        <button type="button" data-left="350" data-width="100" data-current>
          Returns
        </button>
      </ScrollRow>,
    );

    expect(screen.getByTestId("track").scrollLeft).toBe(116);
  });

  it("stays put when the current entry already fits", () => {
    render(row(100));

    expect(screen.getByTestId("track").scrollLeft).toBe(0);
  });

  it("brings back an entry that would stand under the arrow at the start", () => {
    const { rerender } = render(row(350));
    const track = screen.getByTestId("track");
    track.scrollLeft = 200;

    rerender(
      <ScrollRow data-testid="track">
        <a href="#stock" data-left="20" data-width="100" aria-current="page">
          Stock
        </a>
      </ScrollRow>,
    );

    // It starts 20 into the track; the arrow and its fade take 56.
    expect(track.scrollLeft).toBe(164);
  });

  it("leaves the reader's own scrolling be on a later render", () => {
    const { rerender } = render(row(350));
    const track = screen.getByTestId("track");
    track.scrollLeft = 10;

    rerender(row(350, "Waste (2)"));

    expect(track.scrollLeft).toBe(10);
  });

  describe("while the row changes size", () => {
    const resized: (() => void)[] = [];
    beforeEach(() => {
      resized.length = 0;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            resized.push(callback);
          }
          observe() {}
          disconnect() {}
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    /** A font arriving: the labels take more room, and the entry moves. */
    const moveTo = (left: number) => {
      screen.getByText("Waste").dataset.left = String(left);
      act(() => resized.forEach((callback) => callback()));
    };

    it("keeps the current entry in view", () => {
      render(row(350));
      // 116 scrolled in so far; the entry now ends at 394 of the track's 390.
      moveTo(294);

      expect(screen.getByTestId("track").scrollLeft).toBe(176);
    });

    it("leaves a row the reader has scrolled", () => {
      render(row(350));
      const track = screen.getByTestId("track");
      track.scrollLeft = 10;
      moveTo(400);

      expect(track.scrollLeft).toBe(10);
    });
  });
});
