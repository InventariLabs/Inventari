import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tabs, TabsContent, TabsList, TabsPanels, TabsTrigger } from "./Tabs";

const bar = (props?: {
  scrollable?: boolean;
  wrap?: boolean;
  className?: string;
  size?: "sm" | "default";
}) => {
  const { size, ...list } = props ?? {};
  return (
    <Tabs defaultValue="a">
      <TabsList {...list} aria-label="Sections">
        <TabsTrigger value="a" size={size}>
          First
        </TabsTrigger>
        <TabsTrigger value="b" size={size}>
          Second
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
};

/** The box inside the bar that its tabs scroll in. */
const trackOf = (list: HTMLElement) =>
  list.querySelector<HTMLElement>(".overflow-x-auto");

describe("TabsList", () => {
  it("scrolls its own tabs by default", () => {
    render(bar());
    const list = screen.getByRole("tablist");

    expect(trackOf(list)).toContainElement(
      screen.getByRole("tab", { name: "Second" }),
    );
    expect(list.className).toContain("max-w-full");
  });

  it("stands an arrow at the end that hides tabs, beside the track", () => {
    const wide = vi
      .spyOn(Element.prototype, "scrollWidth", "get")
      .mockReturnValue(500);
    render(bar());

    const list = screen.getByRole("tablist");
    const arrow = list.querySelector('[data-scroll-arrow="end"]');
    expect(arrow).toHaveAttribute("aria-hidden", "true");
    expect(trackOf(list)).not.toContainElement(arrow as HTMLElement);
    wide.mockRestore();
  });

  it("lays a column of tabs out as it is given, with no track", () => {
    render(
      <Tabs defaultValue="a" orientation="vertical">
        <TabsList className="flex-col">
          <TabsTrigger value="a">First</TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    const list = screen.getByRole("tablist");
    expect(trackOf(list)).toBeNull();
    expect(screen.getByRole("tab").parentElement).toBe(list);
  });

  /**
   * A plain `justify-center` in a scroll container puts the first tab at a
   * negative scroll offset, where no gesture reaches it — the row centres
   * until it overflows, then it starts.
   */
  it("centres the tabs only while they fit", () => {
    render(bar());

    expect(screen.getByRole("tablist").className).toContain(
      "[justify-content:safe_center]",
    );
  });

  it("hides the scrollbar it scrolls with", () => {
    render(bar());
    const track = trackOf(screen.getByRole("tablist"));

    expect(track).toHaveClass(
      "[scrollbar-width:none]",
      "[&::-webkit-scrollbar]:hidden",
    );
  });

  /**
   * jsdom lays nothing out, so what is pinned is what gives `flex-1` triggers
   * something to share: a track as wide as the bar, not as wide as the tabs.
   */
  it("fills a bar made wider than its tabs, and centres them in it", () => {
    render(bar({ className: "w-full" }));

    expect(trackOf(screen.getByRole("tablist"))).toHaveClass(
      "flex-auto",
      "[justify-content:safe_center]",
    );
  });

  it("lets a caller opt out", () => {
    render(bar({ scrollable: false }));

    expect(trackOf(screen.getByRole("tablist"))).toBeNull();
  });

  /**
   * Below `md:` a tab row is one line that scrolls; from there a bar that asks
   * to wrap lays its tabs out itself, as if the track were not there.
   */
  it("wraps from md up only, when asked", () => {
    render(bar({ wrap: true }));

    const list = screen.getByRole("tablist");
    const tokens = list.className.split(/\s+/);
    expect(tokens).toContain("md:flex-wrap");
    expect(tokens).not.toContain("flex-wrap");
    expect(tokens).toContain("justify-start");
    expect(trackOf(list)).toHaveClass("md:contents");
  });

  it("merges a caller className", () => {
    render(bar({ className: "w-full" }));

    expect(screen.getByRole("tablist").className).toContain("w-full");
  });

  /**
   * jsdom has no layout, so the height cannot be measured here — what is
   * pinned is the rule that produced it. A fixed 40px bar leaves 28px between
   * its paddings, which is a `size="sm"` tab exactly and 12px short of a
   * default one; the oversized tab then filled the padding it should have sat
   * inside, and the active tab's ring, drawn just outside its box, was clipped
   * by the scrollport. Only the sides of it survived.
   */
  it("takes its height from the tabs rather than pinning one", () => {
    render(bar());

    expect(screen.getByRole("tablist").className).toContain("h-auto");
    expect(screen.getByRole("tablist").className).not.toContain("h-10");
  });

  it("is no taller than its tabs beside a phone's other controls", () => {
    render(bar());

    const classes = screen.getByRole("tablist").className.split(/\s+/);
    expect(classes).toContain("py-0");
    expect(classes).toContain("md:py-1.5");
    expect(classes).not.toContain("p-1.5");
  });

  it("keeps the ring that marks the active tab", () => {
    render(bar());

    // The clipping was the bug, not the ring — it still has to be asked for.
    expect(screen.getByRole("tab", { name: "First" }).className).toContain(
      "[&[data-state=active]:not(:focus-visible)]:ring-1",
    );
  });

  it.each(["sm", "default"] as const)(
    "gives the active %s tab the focus ring, not the grey one that marks it",
    (size) => {
      render(
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a" size={size}>
              First
            </TabsTrigger>
          </TabsList>
        </Tabs>,
      );

      const classes = screen.getByRole("tab").className.split(/\s+/);
      expect(classes).toContain("focus-visible:ring-ring");
      // Two attribute-and-state rules of one weight: the grey one, later in
      // the sheet, would win over the focus ring.
      expect(
        classes.filter((c) => /^(?:dark:)?data-\[state=active\]:ring-/.test(c)),
      ).toEqual([]);
    },
  );

  it("draws the active and focus rings inside the unpadded phone strip", () => {
    render(bar());

    // Below `md:` the tab fills the strip, so an outer ring would
    // be clipped by the horizontal scrollport. Inset rings stay visible.
    expect(screen.getByRole("tab", { name: "First" }).className).toContain(
      "max-md:ring-inset",
    );
  });
});

describe("TabsTrigger", () => {
  /**
   * At 320px three tabs with long labels overflow their buttons: the text
   * bleeds into the next tab because `whitespace-nowrap` prevents wrapping
   * and nothing clips the overflow. The result is unreadable overlapping
   * letters ("Domyślne składnPki" for "Domyślne składniki" + "Przelicznik").
   * Each tab must clip its own text to its own surface.
   */
  it("clips overflowing text to the tab's own surface", () => {
    render(bar());

    const trigger = screen.getByRole("tab", { name: "First" });
    expect(trigger.className).toContain("overflow-hidden");
  });

  /**
   * `flex-1` stretched every tab to fill the row equally, so long labels
   * overflowed their buttons and overlapped instead of letting the bar
   * scroll. `flex-none` lets each tab take its natural width so the
   * TabsList's `overflow-x-auto` can scroll when they exceed the viewport.
   */
  it("takes natural width so the bar can scroll past it", () => {
    render(bar());

    const trigger = screen.getByRole("tab", { name: "First" });
    expect(trigger.className).toContain("flex-none");
    expect(trigger.className).not.toContain("flex-1");
  });
});

/**
 * Two import sheets changed height with every tab — 48px and 120px, centred,
 * so the whole sheet jumped. A stacked panel shares one grid cell with its
 * siblings, which makes the cell as tall as the tallest of them.
 */
describe("TabsContent stacked", () => {
  const stacked = () => (
    <Tabs defaultValue="a">
      <TabsList aria-label="Sections">
        <TabsTrigger value="a">First</TabsTrigger>
        <TabsTrigger value="b">Second</TabsTrigger>
      </TabsList>
      <TabsPanels data-testid="panels">
        <TabsContent value="a" stacked>
          <p>short panel</p>
        </TabsContent>
        <TabsContent value="b" stacked>
          <p>tall panel</p>
        </TabsContent>
      </TabsPanels>
    </Tabs>
  );

  it("puts every panel in the same grid cell", () => {
    render(stacked());

    expect(screen.getByTestId("panels").className).toContain("grid");
    for (const panel of screen.getAllByRole("tabpanel", { hidden: true })) {
      expect(panel.className).toContain("col-start-1");
      expect(panel.className).toContain("row-start-1");
    }
  });

  it("keeps the hidden panel in the layout but not on the screen", () => {
    render(stacked());

    const panels = screen.getAllByRole("tabpanel", { hidden: true });
    const inactive = panels.find((p) => p.dataset.state === "inactive");
    expect(inactive).toBeDefined();
    // `block` outranks the `hidden` attribute, so the panel still counts
    // towards the height; `invisible` is what hides it.
    expect(inactive?.className).toContain("data-[state=inactive]:block");
    expect(inactive?.className).toContain("data-[state=inactive]:invisible");
  });

  it("keeps every panel mounted so the cell can size to the tallest", () => {
    render(stacked());

    expect(screen.getByText("short panel")).toBeInTheDocument();
    expect(screen.getByText("tall panel")).toBeInTheDocument();
  });

  it("leaves an ordinary panel to unmount when it is not selected", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Sections">
          <TabsTrigger value="a">First</TabsTrigger>
          <TabsTrigger value="b">Second</TabsTrigger>
        </TabsList>
        <TabsContent value="a">
          <p>one</p>
        </TabsContent>
        <TabsContent value="b">
          <p>two</p>
        </TabsContent>
      </Tabs>,
    );

    expect(screen.getByText("one")).toBeInTheDocument();
    expect(screen.queryByText("two")).toBeNull();
  });
});

/**
 * A tab names the panel it controls, and Radix fills `aria-controls` in on
 * every trigger. A bar that only filters or switches something outside its
 * root mounts no panel, so the selected tab pointed at an id nothing on the
 * page carries — an invalid reference axe reports as critical.
 */
describe("Tabs without panels", () => {
  it("names the panel a tab controls when the panels exist", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Sections">
          <TabsTrigger value="a">First</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Panel</TabsContent>
      </Tabs>,
    );

    const controls = screen
      .getByRole("tab", { name: "First" })
      .getAttribute("aria-controls");
    expect(document.getElementById(controls!)).toHaveTextContent("Panel");
  });

  it("names no panel when the bar has none", () => {
    render(
      <Tabs defaultValue="a" panels={false}>
        <TabsList aria-label="Filter">
          <TabsTrigger value="a">First</TabsTrigger>
          <TabsTrigger value="b">Second</TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).not.toHaveAttribute("aria-controls");
    }
  });
});

/**
 * jsdom lays nothing out and holds no scroll position, so both are stated: a
 * strip 390px wide whose last tab stands past its right edge.
 */
describe("TabsList — the open tab is on screen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as { scrollLeft?: number }).scrollLeft;
  });

  const lay = () => {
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
          44,
        );
      },
    );
  };

  const strip = (open: string) => (
    <Tabs defaultValue="data" value={open} panels={false}>
      <TabsList>
        <TabsTrigger value="data" data-left="0" data-width="100">
          Data
        </TabsTrigger>
        <TabsTrigger value="sales" data-left="350" data-width="100">
          Sales
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );

  it("scrolls to the tab a link opens", () => {
    lay();
    render(strip("sales"));

    // 450 is the tab's right edge; 56 more keeps it clear of the arrow.
    expect(trackOf(screen.getByRole("tablist"))!.scrollLeft).toBe(116);
  });

  it("follows the selection, and leaves the reader's scrolling be", () => {
    lay();
    const { rerender } = render(strip("data"));
    const list = trackOf(screen.getByRole("tablist"))!;
    expect(list.scrollLeft).toBe(0);

    rerender(strip("sales"));
    expect(list.scrollLeft).toBe(116);

    list.scrollLeft = 10;
    rerender(strip("sales"));
    expect(list.scrollLeft).toBe(10);
  });
});
