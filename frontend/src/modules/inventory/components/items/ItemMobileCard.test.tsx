import { render, screen, fireEvent, act, within } from "@/test/utils";
import { describe, it, expect, vi, afterEach } from "vitest";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Item } from "@/types";
import ItemMobileCard from "./ItemMobileCard";
import { makeStorageSummary } from "@/test/factories/storage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), dismiss: vi.fn() },
}));

/**
 * The card's text block is a real button named after the product it opens,
 * so keyboards reach it and screen readers announce it as one.
 */

const makeItem = (overrides: Partial<Item> = {}): Item =>
  ({
    id: "item-1",
    name: "Rack 42U Open Frame",
    quantity: 3,
    organization_id: "org-1",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    is_deleted: false,
    ...overrides,
  }) as Item;

const baseProps = () => ({
  storages: [],
  categories: [],
  onItemClick: vi.fn(),
  onConsume: vi.fn(),
  onOpenActions: vi.fn(),
  consumingId: null,
  isSelected: false,
  onToggleSelect: vi.fn(),
  onSwipeExit: vi.fn(),
});

describe("ItemMobileCard — row as a button", () => {
  it("exposes the product name as a button", () => {
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    expect(
      screen.getByRole("button", { name: /^Rack 42U Open Frame/ }),
    ).toBeInTheDocument();
  });

  it("fires onItemClick exactly once on Enter", async () => {
    const user = userEvent.setup();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    const target = screen.getByRole("button", { name: /^Rack 42U Open Frame/ });
    target.focus();
    await user.keyboard("{Enter}");

    expect(props.onItemClick).toHaveBeenCalledTimes(1);
    expect(props.onItemClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "item-1" }),
    );
  });

  it("shows the quantity as a figure that opens nothing", async () => {
    const user = userEvent.setup();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    await user.click(screen.getByText("3"));

    expect(
      screen.queryByRole("button", { name: /set stock alert/i }),
    ).not.toBeInTheDocument();
    expect(props.onItemClick).not.toHaveBeenCalled();
  });

  it("still fires onItemClick on a plain tap of the text block", () => {
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    fireEvent.click(
      screen.getByRole("button", { name: /^Rack 42U Open Frame/ }),
    );
    expect(props.onItemClick).toHaveBeenCalledTimes(1);
  });
});

describe("ItemMobileCard — actions trigger", () => {
  it("opens the actions sheet instead of replaying the row tap", async () => {
    const user = userEvent.setup();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    await user.click(
      screen.getByRole("button", {
        name: "Product actions: Rack 42U Open Frame",
      }),
    );

    expect(props.onOpenActions).toHaveBeenCalledTimes(1);
    expect(props.onOpenActions).toHaveBeenCalledWith(
      expect.objectContaining({ id: "item-1" }),
    );
    expect(props.onItemClick).not.toHaveBeenCalled();
  });
});

describe("ItemMobileCard — the actions button names its product", () => {
  it("tells two cards' buttons apart", () => {
    render(
      <>
        <ItemMobileCard item={makeItem()} {...baseProps()} />
        <ItemMobileCard
          item={makeItem({ id: "item-2", name: "Hex nut 120" })}
          {...baseProps()}
        />
      </>,
    );

    expect(
      screen.getByRole("button", { name: "Product actions: Hex nut 120" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Product actions: Rack 42U Open Frame",
      }),
    ).toBeInTheDocument();
  });
});

describe("ItemMobileCard — quick actions keep their own touch targets", () => {
  it("offers no Remove 1 unit on a product used up to zero", () => {
    render(
      <ItemMobileCard item={makeItem({ quantity: "0" })} {...baseProps()} />,
    );

    expect(
      screen.getByRole("button", {
        name: "Remove 1 of Rack 42U Open Frame",
      }),
    ).toBeDisabled();
  });

  // The remove sheet opens empty for a record counted in grams; the card's
  // button that opens it says so instead of promising one gram.
  it("names no amount on the remove button of a record counted in grams", () => {
    render(
      <ItemMobileCard
        item={makeItem({
          quantity: "800",
          uom_id: "uom-g",
          uom: {
            id: "uom-g",
            name: "g",
            symbol: "g",
            category_name: "Weight",
            rounding: "0.001000",
          },
        })}
        {...baseProps()}
      />,
    );

    expect(
      screen.getByRole("button", {
        name: "Remove some of Rack 42U Open Frame",
      }),
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Remove 1/ })).toBeNull();
  });

  // jsdom has no layout, so this pins the classes that make the geometry:
  // two full 44 px buttons in one column, spaced by a gap, with nothing that
  // grows a hit area past its box (a pseudo-element inset, a negative margin).
  // Measured in a browser at 390, 360 and 320 px: 44x44 each, no overlap
  // between the buttons of a row or of neighbouring rows.
  it("gives each action a 44 px box and spaces them instead of overlapping them", () => {
    render(<ItemMobileCard item={makeItem()} {...baseProps()} />);

    const remove = screen.getByRole("button", {
      name: "Remove 1 of Rack 42U Open Frame",
    });
    const more = screen.getByRole("button", {
      name: "Product actions: Rack 42U Open Frame",
    });

    for (const button of [remove, more]) {
      expect(button.className).toContain("h-11");
      expect(button.className).toContain("w-11");
      expect(button.className).not.toMatch(/after:|-m[trblxy]?-/);
    }
    expect(remove.parentElement).toBe(more.parentElement);
    expect(remove.parentElement?.className).toMatch(/\bflex-col\b/);
    expect(remove.parentElement?.className).toMatch(/\bgap-/);
  });

  it("offers no add action on the phone card, so a tap cannot add stock", () => {
    render(<ItemMobileCard item={makeItem()} {...baseProps()} />);

    expect(screen.queryByRole("button", { name: /add 1/i })).toBeNull();
  });
});

it("ItemMobileCard — shows a partly used pack as the fraction left", () => {
  render(
    <ItemMobileCard
      item={makeItem({
        quantity: "0.900",
        uom: { symbol: "pack", rounding: "1.000000" } as Item["uom"],
      })}
      {...baseProps()}
    />,
  );

  expect(screen.getByText("0.9")).toBeInTheDocument();
});

it("ItemMobileCard — keeps the unit readable beside the badge over a photo", () => {
  render(
    <ItemMobileCard
      item={makeItem({
        image_url: "/rack.jpg",
        uom: { symbol: "kg" } as Item["uom"],
      })}
      {...baseProps()}
    />,
  );

  // The photo leaves room for the number alone; a screen reader gets the unit.
  expect(screen.getByText("kg")).toHaveClass("sr-only");
});

describe("ItemMobileCard — selection mode", () => {
  it("swaps the quantity badge for a checkbox and the row tap for a toggle", async () => {
    const user = userEvent.setup();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} selectionMode />);

    // Checkbox in the slot the quantity badge occupies…
    expect(
      screen.getByRole("checkbox", { name: /rack 42u/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("3")).toBeNull();
    // …and the quick actions stand down so the models never share the card.
    expect(
      screen.queryByRole("button", { name: /product actions/i }),
    ).toBeNull();

    // The row tap toggles selection instead of opening the product.
    await user.click(
      screen.getByRole("button", { name: /^Rack 42U Open Frame/ }),
    );
    expect(props.onToggleSelect).toHaveBeenCalledTimes(1);
    expect(props.onToggleSelect).toHaveBeenCalledWith("item-1");
    expect(props.onItemClick).not.toHaveBeenCalled();
  });
});

describe("ItemMobileCard — low stock speaks in a word", () => {
  it("shows the warning badge only below the threshold", () => {
    const props = baseProps();
    render(
      <ItemMobileCard
        item={makeItem({ quantity: "1", min_quantity: 2 })}
        {...props}
      />,
    );
    expect(screen.getByText("Low")).toBeInTheDocument();
  });

  it("carries no signal when the threshold is set but met", () => {
    const props = baseProps();
    const { container } = render(
      <ItemMobileCard
        item={makeItem({ quantity: "10", min_quantity: 2 })}
        {...props}
      />,
    );
    expect(screen.queryByText("Low")).toBeNull();
    expect(container.querySelector('[class*="border-l-amber"]')).toBeNull();
  });

  it("carries no signal without a threshold", () => {
    const props = baseProps();
    const { container } = render(
      <ItemMobileCard item={makeItem({ min_quantity: null })} {...props} />,
    );
    expect(screen.queryByText("Low")).toBeNull();
    expect(container.querySelector('[class*="border-l-amber"]')).toBeNull();
  });
});

/**
 * `aria-label={item.name}` replaced the name computed from the
 * content, so location, barcode, SKU, the expiry badge and the "Low" badge
 * added by stopped being announced — the badge spoke to the eye only.
 */
describe("ItemMobileCard — the row name carries its metadata", () => {
  it("announces the low-stock word as part of the row name", () => {
    const props = baseProps();
    render(
      <ItemMobileCard
        item={makeItem({
          quantity: "1",
          min_quantity: 2,
          template: { sku: "SKU-9001" } as Item["template"],
        })}
        {...props}
      />,
    );

    const row = screen.getByRole("button", { name: /low/i });
    expect(row).toHaveAccessibleName(/Rack 42U Open Frame/);
    expect(row).toHaveAccessibleName(/SKU-9001/);
  });

  it("still opens the product exactly once on click and on Enter", async () => {
    const user = userEvent.setup();
    const props = baseProps();
    render(
      <ItemMobileCard
        item={makeItem({ quantity: "1", min_quantity: 2 })}
        {...props}
      />,
    );

    const row = screen.getByRole("button", { name: /^Rack 42U Open Frame/ });
    await user.click(row);
    expect(props.onItemClick).toHaveBeenCalledTimes(1);

    row.focus();
    await user.keyboard("{Enter}");
    expect(props.onItemClick).toHaveBeenCalledTimes(2);
  });
});

/**
 * A left swipe asks one question, consumed or thrown away; the Undo window then
 * stands in for a confirmation, and the answer is booked when it closes.
 */
describe("ItemMobileCard — swiping a record off asks what happened to it", () => {
  afterEach(() => {
    // A test that leaves a window open books through state shared by rebuilt
    // cards, so close it before the timers go: no promise outlives its test.
    if (vi.isFakeTimers()) {
      act(() => {
        vi.advanceTimersByTime(5000);
      });
    }
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  const swipeLeft = (card: HTMLElement) => {
    fireEvent.touchStart(card, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchMove(card, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(card);
  };

  const swipeAndAnswer = (answer: "Consumed" | "Thrown away") => {
    swipeLeft(screen.getByTestId("item-row"));
    fireEvent.click(screen.getByRole("button", { name: answer }));
  };

  /** Renders the toast body sonner was handed, so its wording can be read. */
  const renderToastBody = () => {
    const body = vi.mocked(toast.success).mock.calls[0][0];
    if (typeof body !== "function") throw new Error("toast body is not a node");
    return render(<>{body()}</>);
  };

  it("asks first and books nothing until it is answered", () => {
    vi.useFakeTimers();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    swipeLeft(screen.getByTestId("item-row"));
    act(() => {
      vi.advanceTimersByTime(6000);
    });

    expect(screen.getByText("Consumed or thrown away?")).toBeInTheDocument();
    expect(props.onSwipeExit).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    ["Consumed", "USED"],
    ["Thrown away", "DISPOSED"],
  ] as const)(
    "books the whole quantity as %s once the Undo window closes",
    (answer, reason) => {
      vi.useFakeTimers();
      const props = baseProps();
      render(<ItemMobileCard item={makeItem()} {...props} />);

      swipeAndAnswer(answer);
      // Nothing yet: the window is the user's chance to take it back.
      expect(props.onSwipeExit).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(props.onSwipeExit).toHaveBeenCalledTimes(1);
      expect(props.onSwipeExit).toHaveBeenCalledWith("item-1", 3, reason);
    },
  );

  it("says what is about to happen, with Undo", () => {
    vi.useFakeTimers();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    swipeAndAnswer("Thrown away");

    const { getByText, getByRole } = renderToastBody();
    expect(
      getByText("Rack 42U Open Frame will be marked as thrown away"),
    ).toBeInTheDocument();
    expect(getByRole("button", { name: /undo/i })).toBeInTheDocument();
  });

  it("keeps the Undo label on one line beside a long sentence", () => {
    // jsdom lays nothing out, so the test reads the rule that does: the
    // sentence may wrap, the button may neither shrink nor break its label.
    vi.useFakeTimers();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    swipeAndAnswer("Thrown away");

    const { getByRole } = renderToastBody();
    const undo = getByRole("button", { name: /undo/i });
    expect(undo).toHaveClass("shrink-0", "whitespace-nowrap");
  });

  it("books nothing when Undo is pressed", () => {
    // Fake timers from the start: the Undo click has to land inside the same
    // window the booking is waiting on. (fireEvent, not userEvent — the
    // latter schedules its own real timers.)
    vi.useFakeTimers();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    swipeAndAnswer("Consumed");

    const { getByRole } = renderToastBody();
    fireEvent.click(getByRole("button", { name: /undo/i }));

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(props.onSwipeExit).not.toHaveBeenCalled();
    expect(toast.dismiss).toHaveBeenCalled();
  });

  it("keeps Undo on screen when the card unmounts inside the window", () => {
    vi.useFakeTimers();
    const props = baseProps();
    const { unmount } = render(<ItemMobileCard item={makeItem()} {...props} />);

    swipeAndAnswer("Consumed");
    unmount();

    // The toast belongs to the app-level toaster, not to the row: leaving the
    // list must not take away the one control that can still cancel.
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it("a second answer replaces the first promise, so the record is booked once", () => {
    // Two answers inside the window arm two timers. Overwriting the cancel ref
    // without releasing the previous cancel would book the record twice; the
    // newer answer is the one the reader last chose.
    vi.useFakeTimers();
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    swipeAndAnswer("Consumed");
    swipeAndAnswer("Thrown away");
    act(() => {
      vi.advanceTimersByTime(6000);
    });

    expect(props.onSwipeExit).toHaveBeenCalledTimes(1);
    expect(props.onSwipeExit).toHaveBeenCalledWith("item-1", 3, "DISPOSED");
  });

  it("a newer answer on a rebuilt card takes the earlier promise back", () => {
    // Leaving the list unmounts the row and the list remounts a fresh one, but
    // the Undo window lives on. The second answer must still release the first
    // promise for the same record: otherwise both windows close and the record
    // is booked twice — first as used, then against stock the first took.
    vi.useFakeTimers();
    const props = baseProps();
    const first = render(<ItemMobileCard item={makeItem()} {...props} />);

    swipeAndAnswer("Consumed");
    first.unmount();

    render(<ItemMobileCard item={makeItem()} {...props} />);
    swipeAndAnswer("Thrown away");
    act(() => {
      vi.advanceTimersByTime(6000);
    });

    expect(props.onSwipeExit).toHaveBeenCalledTimes(1);
    expect(props.onSwipeExit).toHaveBeenCalledWith("item-1", 3, "DISPOSED");
  });

  it("asks nothing of a record that holds nothing", () => {
    const props = baseProps();
    render(<ItemMobileCard item={makeItem({ quantity: "0" })} {...props} />);

    swipeLeft(screen.getByTestId("item-row"));

    expect(
      screen.queryByText("Consumed or thrown away?"),
    ).not.toBeInTheDocument();
  });
});

/**
 * the row button drew Chrome's default outline instead of the
 * app's ring, and the quantity badge — which opens the threshold dialog —
 * announced itself as "3" or "3 PCS.", because a `title` names nothing that
 * already has content.
 */
describe("ItemMobileCard — focus ring and the quantity badge's name", () => {
  it("draws the app's focus ring on the row button", () => {
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} />);

    const row = screen.getByRole("button", { name: /^Rack 42U Open Frame/ });
    expect(row.className).toContain("focus-visible:ring-2");
    expect(row.className).toContain("focus-visible:ring-ring");
    expect(row.className).toContain("focus-visible:outline-none");
  });
});

/**
 * The card's quick actions are icon-only — on a phone no tooltip ever
 * appears, so the words also live in the row's menu — but a pointer or a
 * keyboard reaching the card still has to read what the icons do. Same
 * mechanism as the desktop row: a tooltip of the app's own on hover and
 * focus, carrying the accessible name's words.
 */
describe("ItemMobileCard — quick actions carry their words", () => {
  // The tooltip carries the visible words; the accessible name may add to
  // them (here the product), and must start with them (WCAG 2.5.3).
  const NAMES = [
    ["Remove 1 of Rack 42U Open Frame", "Remove 1"],
    ["Product actions: Rack 42U Open Frame", "Product actions"],
  ];

  it("shows every icon action's words in a tooltip, the same words as its name", () => {
    render(<ItemMobileCard item={makeItem()} {...baseProps()} />);

    for (const [name, words] of NAMES) {
      const button = screen.getByRole("button", { name });
      const tip = within(button).getByRole("tooltip");
      expect(tip).toHaveTextContent(words);
      expect(button.getAttribute("aria-label")).toContain(
        tip.textContent ?? "",
      );
    }
  });

  it("reveals the tooltip on hover and on focus, and keeps it clear of the card's clip", () => {
    // The card is `overflow-hidden` (the swipe moves it), so a bubble above
    // the button is cut at the card's edge. It opens to the left, over the
    // card's own content, where the card lets it through.
    render(<ItemMobileCard item={makeItem()} {...baseProps()} />);

    for (const [name] of NAMES) {
      const button = screen.getByRole("button", { name });
      const tip = within(button).getByRole("tooltip");
      expect(button.className).toContain("group/tooltip");
      expect(tip.className).toContain(
        "[@media(hover:hover)]:group-hover/tooltip:opacity-100",
      );
      expect(tip.className).toContain(
        "group-focus-visible/tooltip:opacity-100",
      );
      expect(tip.className).toContain("pointer-events-none");
      expect(tip.className).toContain("right-full");
    }
  });
});

describe("ItemMobileCard — an account that cannot write", () => {
  it.each([
    ["with a photo", { image_url: "https://example.test/rack.jpg" }],
    ["without a photo", {}],
  ])("shows the quantity but offers no stock alert %s", (_label, extra) => {
    render(
      <ItemMobileCard
        item={makeItem({ quantity: "3", ...extra } as Partial<Item>)}
        {...baseProps()}
        canWrite={false}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /set stock alert/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTitle("Set stock alert")).not.toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("offers no actions sheet and no consume — the card itself opens the product page", async () => {
    const props = baseProps();
    render(<ItemMobileCard item={makeItem()} {...props} canWrite={false} />);

    expect(
      screen.queryByRole("button", { name: /consume/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /product actions/i }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("heading", { name: "Rack 42U Open Frame" }),
    );
    expect(props.onItemClick).toHaveBeenCalledTimes(1);
  });
});

describe("ItemMobileCard — a used-up record", () => {
  it("says used up, not the name of the system's place for it", () => {
    render(
      <ItemMobileCard
        item={makeItem({
          quantity: "0",
          location_id: "consumed",
        } as Partial<Item>)}
        {...baseProps()}
        storages={
          [
            { id: "consumed", name: "Consumed (Virtual)", usage: "customer" },
          ] as never
        }
      />,
    );

    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    expect(screen.queryByText("Consumed (Virtual)")).not.toBeInTheDocument();
  });

  it("names the shelf the record left before it was emptied", () => {
    render(
      <ItemMobileCard
        item={makeItem({
          quantity: "0",
          location_id: "consumed",
          metadata: { emptied_from: "pantry" },
        } as Partial<Item>)}
        {...baseProps()}
        storages={[
          makeStorageSummary({ id: "pantry", name: "Pantry" }),
          makeStorageSummary({
            id: "consumed",
            name: "Consumed (Virtual)",
            usage: "customer",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    expect(screen.getByText("Previously: Pantry")).toBeInTheDocument();
    const line = screen.getByTestId("item-previous-location");
    expect(line.querySelector("span")).toHaveClass("break-words");
    expect(line.querySelector("span")).not.toHaveClass("truncate");
  });

  it("does not name an emptied shelf while the record stands on a real shelf", () => {
    render(
      <ItemMobileCard
        item={makeItem({
          quantity: "3",
          location_id: "pantry",
          metadata: { emptied_from: "pantry" },
        } as Partial<Item>)}
        {...baseProps()}
        storages={[
          makeStorageSummary({ id: "pantry", name: "Pantry" }),
          makeStorageSummary({
            id: "consumed",
            name: "Consumed (Virtual)",
            usage: "customer",
          }),
        ]}
      />,
    );

    expect(screen.queryByText(/Previously:/)).not.toBeInTheDocument();
  });
});

describe("ItemMobileCard — the places are still on their way", () => {
  it("does not call the place Unknown before the list that names it arrived", () => {
    render(
      <ItemMobileCard
        item={makeItem({ location_id: "place-1" } as Partial<Item>)}
        {...baseProps()}
        storages={undefined}
      />,
    );

    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  it("still says Unknown for a place the arrived list does not hold", () => {
    render(
      <ItemMobileCard
        item={makeItem({ location_id: "gone" } as Partial<Item>)}
        {...baseProps()}
        storages={[{ id: "place-1", name: "Pantry" }] as never}
      />,
    );

    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });
});

describe("ItemMobileCard — the place is read whole", () => {
  it("names the place and what holds it, wrapping rather than cutting", () => {
    render(
      <ItemMobileCard
        item={makeItem({ location_id: "fridge" } as Partial<Item>)}
        {...baseProps()}
        storages={[
          makeStorageSummary({ id: "kitchen", name: "Kitchen" }),
          makeStorageSummary({
            id: "fridge",
            name: "Fridge",
            parent_id: "kitchen",
          }),
        ]}
      />,
    );

    const place = screen.getByTitle("Kitchen › Fridge");
    expect(place).toHaveTextContent("FridgeKitchen");
    expect(place).toHaveClass("min-w-0", "break-words");
    expect(place).not.toHaveClass("truncate");
  });
});

describe("ItemMobileCard — a place at a partner", () => {
  it("names the partner beside the place", () => {
    render(
      <ItemMobileCard
        item={makeItem({ location_id: "stall" } as Partial<Item>)}
        {...baseProps()}
        storages={[
          makeStorageSummary({
            id: "stall",
            name: "Stoisko",
            at_partner_name: "Lipowa",
          }),
        ]}
      />,
    );

    expect(screen.getByText("Stoisko · at Lipowa")).toBeInTheDocument();
  });
});

describe("ItemMobileCard — an opened package", () => {
  it("is marked, unlike a sealed one", () => {
    const { rerender } = render(
      <ItemMobileCard item={makeItem()} {...baseProps()} />,
    );
    expect(screen.queryByText("Opened")).not.toBeInTheDocument();

    rerender(
      <ItemMobileCard
        item={makeItem({ metadata: { opened: { at: "2026-12-01" } } })}
        {...baseProps()}
      />,
    );
    expect(screen.getByText("Opened")).toBeInTheDocument();
  });
});

describe("ItemMobileCard — a long name", () => {
  it("wraps the product name instead of cutting it to one line", () => {
    render(
      <ItemMobileCard
        item={makeItem({
          name: "Sok jabłkowy tłoczony na zimno z sadu pod Warszawą",
        })}
        {...baseProps()}
      />,
    );

    const heading = screen.getByRole("heading", { name: /Sok jabłkowy/ });
    expect(heading).toHaveClass("line-clamp-2", "break-words");
    expect(heading).not.toHaveClass("truncate");
  });
});

describe("ItemMobileCard — a record of a batch", () => {
  it("names the batch", () => {
    render(
      <ItemMobileCard item={makeItem({ lot_name: "B-1" })} {...baseProps()} />,
    );

    expect(screen.getByText("Batch B-1")).toBeInTheDocument();
  });
});
