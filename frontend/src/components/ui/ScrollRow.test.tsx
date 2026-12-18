import { render, screen } from "@testing-library/react";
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

    // 450 is the entry's right edge; 24 more keeps it clear of the fade.
    expect(screen.getByTestId("track").scrollLeft).toBe(84);
  });

  it("stays put when the current entry already fits", () => {
    render(row(100));

    expect(screen.getByTestId("track").scrollLeft).toBe(0);
  });

  it("leaves the reader's own scrolling be on a later render", () => {
    const { rerender } = render(row(350));
    const track = screen.getByTestId("track");
    track.scrollLeft = 10;

    rerender(row(350, "Waste (2)"));

    expect(track.scrollLeft).toBe(10);
  });
});
