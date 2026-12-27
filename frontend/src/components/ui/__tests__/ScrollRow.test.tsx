import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { ScrollRow } from "@/components/ui/ScrollRow";

/**
 * jsdom reports zero for every layout measurement, so the tests below that
 * look at the scrollbar and the caller's role and name need no layout. The
 * edge fade does: its describe block further down gives the track a width and
 * a scroll position by hand.
 */
describe("ScrollRow", () => {
  it("hides the native scrollbar in every engine", () => {
    render(<ScrollRow data-testid="track">chips</ScrollRow>);
    const track = screen.getByTestId("track");

    expect(track.className).toContain("overflow-x-auto");
    expect(track.className).toContain("[scrollbar-width:none]");
    expect(track.className).toContain("[-ms-overflow-style:none]");
    expect(track.className).toContain("[&::-webkit-scrollbar]:hidden");
  });

  it("pads the track vertically, compensated by a negative margin", () => {
    // `overflow-x: auto` makes the vertical axis clip too, and a track exactly
    // as tall as its children cuts off whatever they paint outside their
    // border-box — the top and bottom of an active chip's `ring-*` and of any
    // keyboard focus `outline`. The padding makes room for that paint; the
    // negative margin keeps the layout unchanged. If this regresses, the clip
    // comes back for every ScrollRow caller at once.
    render(<ScrollRow data-testid="track">chips</ScrollRow>);
    const track = screen.getByTestId("track");

    expect(track.className).toContain("py-1");
    expect(track.className).toContain("-my-1");
  });

  it("keeps the caller's role, name and layout classes", () => {
    render(
      <ScrollRow role="group" aria-label="Status" className="flex gap-2">
        <button type="button">Draft</button>
      </ScrollRow>,
    );

    const group = screen.getByRole("group", { name: "Status" });
    expect(group.className).toContain("flex gap-2");
    // The children stay in the tab order; the track adds no stop of its own.
    expect(group).not.toHaveAttribute("tabindex");
    expect(screen.getByRole("button", { name: "Draft" })).toBeInTheDocument();
  });
});

/**
 * A clipping track shaves whatever its children paint outside their border
 * box, on every side it clips — not just the two the first fix covered.
 * The first chip in every filter row had its left edge cut against the scroll
 * container, reported from use as "the border is clipped on the left".
 */
describe("ScrollRow — paint room on all four sides", () => {
  it("pads horizontally as well as vertically, and takes the padding back out", () => {
    render(
      <ScrollRow data-testid="track">
        <button>first</button>
      </ScrollRow>,
    );

    const track = screen.getByTestId("track");
    expect(track.className).toContain("px-1");
    expect(track.className).toContain("-mx-1");
    // The vertical half, which was already there and must stay.
    expect(track.className).toContain("py-1");
    expect(track.className).toContain("-my-1");
  });
});

/**
 * The fade at an edge says "there is more this way". jsdom lays nothing out,
 * so the three measurements the row reads are given here; the fade is then
 * read back from the mask the row writes on its track.
 */
describe("ScrollRow — the fade at an edge that still has content behind it", () => {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const saved = new Map<string, PropertyDescriptor | undefined>();

  function stubLayout(clientWidth: number, scrollWidth: number) {
    for (const [name, value] of [
      ["clientWidth", clientWidth],
      ["scrollWidth", scrollWidth],
    ] as const) {
      saved.set(name, Object.getOwnPropertyDescriptor(proto, name));
      Object.defineProperty(proto, name, { configurable: true, value });
    }
  }

  function scrollTo(track: HTMLElement, scrollLeft: number) {
    Object.defineProperty(track, "scrollLeft", {
      configurable: true,
      value: scrollLeft,
    });
    act(() => {
      fireEvent.scroll(track);
    });
  }

  const maskOf = (track: HTMLElement) => track.style.maskImage;

  afterEach(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete proto[name];
    }
    saved.clear();
  });

  it("fades the right edge when the content overflows, and the left only after scrolling", () => {
    stubLayout(300, 900);
    render(<ScrollRow data-testid="track">chips</ScrollRow>);
    const track = screen.getByTestId("track");

    // At the start: content behind the right edge only.
    expect(maskOf(track)).toContain("#000 0,");
    expect(maskOf(track)).toContain("transparent calc(100% - 44px)");

    // In the middle: both edges have content behind them.
    scrollTo(track, 300);
    expect(maskOf(track)).toContain("transparent 44px, #000 56px");
    expect(maskOf(track)).toContain("transparent calc(100% - 44px)");
  });

  it("drops the right fade and keeps the left one once the track is scrolled to its end", () => {
    stubLayout(300, 900);
    render(<ScrollRow data-testid="track">chips</ScrollRow>);
    const track = screen.getByTestId("track");

    scrollTo(track, 600);

    expect(maskOf(track)).toContain("transparent 44px, #000 56px");
    expect(maskOf(track)).not.toContain("transparent calc(100% - 44px)");
    expect(maskOf(track)).toContain("#000 100%");
  });

  it("puts no mask on a row whose content fits, at the start or after a scroll event", () => {
    stubLayout(300, 300);
    render(<ScrollRow data-testid="track">chips</ScrollRow>);
    const track = screen.getByTestId("track");

    expect(maskOf(track)).toBe("");

    scrollTo(track, 0);
    expect(maskOf(track)).toBe("");
    expect(arrows()).toEqual([]);
  });

  const arrows = () =>
    Array.from(document.querySelectorAll("[data-scroll-arrow]")).map((el) =>
      el.getAttribute("data-scroll-arrow"),
    );

  it("stands an arrow at each end that has content behind it, and moves the row", () => {
    stubLayout(300, 900);
    render(<ScrollRow data-testid="track">chips</ScrollRow>);
    const track = screen.getByTestId("track");
    const scrollBy = vi.fn();
    track.scrollBy = scrollBy;

    expect(arrows()).toEqual(["end"]);
    fireEvent.click(document.querySelector("[data-scroll-arrow=end]")!);
    // What the row shows between its two arrows: 300 less 56 at either end.
    expect(scrollBy.mock.lastCall?.[0]).toMatchObject({ left: 188 });

    scrollTo(track, 300);
    expect(arrows()).toEqual(["start", "end"]);
    fireEvent.click(document.querySelector("[data-scroll-arrow=start]")!);
    expect(scrollBy.mock.lastCall?.[0]).toMatchObject({ left: -188 });

    scrollTo(track, 600);
    expect(arrows()).toEqual(["start"]);
    // Nothing new to a keyboard or a screen reader.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps an arrow 44px high on a row shorter than that", () => {
    stubLayout(300, 900);
    render(<ScrollRow data-testid="track">chips</ScrollRow>);

    expect(document.querySelector("[data-scroll-arrow]")).toHaveClass(
      "min-h-touch",
      "w-touch",
    );
  });

  it("only fades a table, so no arrow covers its cells", () => {
    stubLayout(300, 900);
    const { container } = render(
      <ScrollRow arrows={false} data-testid="track">
        table
      </ScrollRow>,
    );

    expect(arrows()).toEqual([]);
    expect(maskOf(screen.getByTestId("track"))).toContain(
      "transparent calc(100% - 0px)",
    );
    // The track itself, with no box around it: callers scroll it by hand.
    expect(container.firstElementChild).toBe(screen.getByTestId("track"));
  });
});
