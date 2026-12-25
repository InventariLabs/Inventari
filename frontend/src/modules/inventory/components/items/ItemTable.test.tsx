import { fireEvent, render, screen, waitFor, within } from "@/test/utils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import userEvent from "@testing-library/user-event";
import type { Item } from "@/types";
import { moduleRegistry } from "@/lib/moduleRegistry";
import ItemTable from "./ItemTable";
import { makeStorageSummary } from "@/test/factories/storage";
import { buildItemTemplate } from "@/test/factories/item";
import { buildCategory } from "@/test/factories/category";

/**
 * A module column that no row on the page fills — "Formula" on a list
 * of products with no bill of materials — was rendered as a column of blanks,
 * taking width from the columns that had something in them.
 */
const makeItem = (id: string, overrides: Partial<Item> = {}): Item =>
  ({
    id,
    name: `Item ${id}`,
    quantity: 1,
    organization_id: "org-1",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    is_deleted: false,
    ...overrides,
  }) as Item;

const baseProps = {
  storages: [],
  categories: [],
  enabledModules: ["maker"],
  onItemClick: vi.fn(),
  selectedIds: [],
  onToggleSelect: vi.fn(),
  onSelectAll: vi.fn(),
};

describe("ItemTable — module column contributors", () => {
  beforeEach(() => {
    vi.spyOn(moduleRegistry, "getColumnContributors").mockReturnValue([
      {
        key: "formula",
        label: "Formula",
        requiredModule: "maker",
        position: "after-name",
        width: "90px",
        hasValue: (item) => Boolean(item.template_id),
        render: () => null,
      },
    ]);
  });

  it("drops a column no row on the page fills", () => {
    render(<ItemTable {...baseProps} items={[makeItem("1"), makeItem("2")]} />);

    expect(screen.queryByText("Formula")).toBeNull();
  });

  it("keeps the column as soon as one row fills it", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1"), makeItem("2", { template_id: "tpl-1" })]}
      />,
    );

    expect(screen.getByText("Formula")).toBeInTheDocument();
  });

  it("drops a column whose own probe says the page has nothing for it", async () => {
    // `hasValue` can only read the row. "Does this product have a formula?"
    // lives behind a query, and every product carries a template, so a
    // template-shaped predicate answered yes for a column of blanks.
    vi.spyOn(moduleRegistry, "getColumnContributors").mockReturnValue([
      {
        key: "formula",
        label: "Formula",
        requiredModule: "maker",
        position: "after-name",
        useHasValues: () => false,
        render: () => null,
      },
    ]);

    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { template_id: "tpl-1" })]}
      />,
    );

    await waitFor(() => expect(screen.queryByText("Formula")).toBeNull());
  });

  it("keeps the column once its probe finds something", async () => {
    vi.spyOn(moduleRegistry, "getColumnContributors").mockReturnValue([
      {
        key: "formula",
        label: "Formula",
        requiredModule: "maker",
        position: "after-name",
        useHasValues: () => true,
        render: () => null,
      },
    ]);

    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { template_id: "tpl-1" })]}
      />,
    );

    expect(await screen.findByText("Formula")).toBeInTheDocument();
  });

  it("renders no cell of a new page before its probe has answered", async () => {
    // A cell may ask its own question on mount. Carrying "yes" over from the
    // previous page mounted the next page's cells before the page's one
    // batched answer was in, and each asked for itself.
    const rendered: string[] = [];
    vi.spyOn(moduleRegistry, "getColumnContributors").mockReturnValue([
      {
        key: "formula",
        label: "Formula",
        requiredModule: "maker",
        position: "after-name",
        // Page one answers at once; page two is still waiting.
        useHasValues: (items) => (items[0].id === "1" ? true : undefined),
        render: (item) => {
          rendered.push(item.id);
          return null;
        },
      },
    ]);

    const { rerender } = render(
      <ItemTable {...baseProps} items={[makeItem("1")]} />,
    );
    expect(await screen.findByText("Formula")).toBeInTheDocument();

    rendered.length = 0;
    rerender(<ItemTable {...baseProps} items={[makeItem("2")]} />);

    expect(screen.queryByText("Formula")).toBeNull();
    expect(rendered).not.toContain("2");
  });

  it("keeps a column that does not say whether it has data", () => {
    vi.spyOn(moduleRegistry, "getColumnContributors").mockReturnValue([
      {
        key: "formula",
        label: "Formula",
        requiredModule: "maker",
        position: "after-name",
        render: () => null,
      },
    ]);

    render(<ItemTable {...baseProps} items={[makeItem("1")]} />);

    expect(screen.getByText("Formula")).toBeInTheDocument();
  });
});

describe("ItemTable — table semantics", () => {
  beforeEach(() => {
    vi.spyOn(moduleRegistry, "getColumnContributors").mockReturnValue([]);
  });

  it("renders a real table with column headers", () => {
    render(<ItemTable {...baseProps} items={[makeItem("1")]} />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    const headers = screen.getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(
      expect.arrayContaining(["Product", "Location", "Quantity"]),
    );
    expect(headers.map((h) => h.textContent)).not.toContain("Actions");
  });

  it("puts each item in its own row", () => {
    render(<ItemTable {...baseProps} items={[makeItem("1"), makeItem("2")]} />);

    // One header row plus one row per item.
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });

  it("marks the sorted column with aria-sort", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1")]}
        sortBy="name"
        sortOrder="asc"
      />,
    );

    expect(
      screen.getByRole("columnheader", { name: "Product" }),
    ).toHaveAttribute("aria-sort", "ascending");
    expect(
      screen.getByRole("columnheader", { name: "Quantity" }),
    ).not.toHaveAttribute("aria-sort");
  });

  it("follows the sort onto another column and direction", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1")]}
        sortBy="quantity"
        sortOrder="desc"
      />,
    );

    expect(
      screen.getByRole("columnheader", { name: "Quantity" }),
    ).toHaveAttribute("aria-sort", "descending");
  });

  it("leaves every column unsorted when the list is ordered by something with no column", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1")]}
        sortBy="created_at"
        sortOrder="desc"
      />,
    );

    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).not.toHaveAttribute("aria-sort");
    }
  });
});

/**
 * The row carries no buttons: its name is a link that a plain press turns into
 * the product's card, and a press elsewhere on the row does the same.
 */
describe("ItemTable — a row opens the card", () => {
  const storages = [makeStorageSummary({ id: "bay-3", name: "Bay 3" })];
  const renderRow = (
    props: Partial<React.ComponentProps<typeof ItemTable>> = {},
  ) => {
    const onItemClick = vi.fn();
    const onToggleSelect = vi.fn();
    render(
      <ItemTable
        {...baseProps}
        {...props}
        storages={storages}
        onItemClick={onItemClick}
        onToggleSelect={onToggleSelect}
        items={[makeItem("1", { location_id: "bay-3", barcode: "5900512" })]}
      />,
    );
    return { onItemClick, onToggleSelect };
  };
  const name = () => screen.getByRole("link", { name: "Item 1" });

  it("names the product as a link to its page that Enter opens as a card", async () => {
    const user = userEvent.setup();
    const { onItemClick } = renderRow();

    expect(name()).toHaveAttribute("href", "/inventory/items/1");
    expect(name()).toHaveAttribute("aria-haspopup", "dialog");
    name().focus();
    await user.keyboard("{Enter}");

    expect(onItemClick).toHaveBeenCalledTimes(1);
    expect(onItemClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "1" }),
    );
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }])(
    "leaves a modified click to the browser (%o)",
    (modifier) => {
      const { onItemClick } = renderRow();

      // True: nothing took the default away from the link.
      expect(fireEvent.click(name(), modifier)).toBe(true);
      expect(onItemClick).not.toHaveBeenCalled();
    },
  );

  it("opens the card on a press elsewhere in the row, and focuses the name", async () => {
    const user = userEvent.setup();
    const { onItemClick } = renderRow();

    await user.click(screen.getByText("5900512"));

    expect(onItemClick).toHaveBeenCalledTimes(1);
    expect(name()).toHaveFocus();
  });

  it("keeps the checkbox and the location's link to themselves", async () => {
    const user = userEvent.setup();
    const { onItemClick, onToggleSelect } = renderRow();
    const box = screen.getByRole("checkbox", { name: "Select Item 1" });

    await user.click(box);
    await user.click(box.closest("td")!);
    await user.click(screen.getByRole("link", { name: /Bay 3/ }));

    expect(onToggleSelect).toHaveBeenCalledWith("1");
    expect(onItemClick).not.toHaveBeenCalled();
  });

  it("carries no action buttons", () => {
    renderRow();

    expect(
      within(screen.getByTestId("item-row")).queryAllByRole("button"),
    ).toEqual([]);
  });

  it("opens for a reader as it does for a writer", async () => {
    const user = userEvent.setup();
    const { onItemClick } = renderRow({ canWrite: false });

    await user.click(name());

    expect(onItemClick).toHaveBeenCalledTimes(1);
  });

  it("marks the row whose card is open", () => {
    render(
      <ItemTable
        {...baseProps}
        openItemId="2"
        items={[makeItem("1"), makeItem("2")]}
      />,
    );

    expect(screen.getByRole("link", { name: "Item 2" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("link", { name: "Item 1" })).not.toHaveAttribute(
      "aria-current",
    );
  });
});

/**
 * The codes and what tells one record from the next stand in one quiet line
 * under the name.
 */
describe("ItemTable — the line under the name", () => {
  const line = () => screen.getByTestId("item-identity").textContent;

  it("lists the codes, the batch and the category in one line", () => {
    render(
      <ItemTable
        {...baseProps}
        categories={[buildCategory({ id: "c1", name: "Tools" })]}
        items={[
          makeItem("1", {
            barcode: "5900512",
            template: { sku: "SKU-9001" } as Item["template"],
            lot_name: "B7",
            category_id: "c1",
          }),
        ]}
      />,
    );

    expect(line()).toBe("5900512 · SKU-9001 · batch B7 · Tools");
  });

  // `break-all` cuts a number wherever the line happens to end.
  it("moves a code or a batch number whole to the next line before splitting it", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { barcode: "5900512", lot_name: "20261224-1" })]}
      />,
    );

    for (const part of ["5900512", "batch 20261224-1"]) {
      expect(screen.getByText(part)).toHaveClass("[overflow-wrap:anywhere]");
      expect(screen.getByText(part)).not.toHaveClass("break-all");
    }
  });

  // A label's prefix is chosen by whoever generates it: STM is only the one
  // offered first.
  it.each(["STM-K9XP", "B12-6UPR"])(
    "shows the label code %s in place of the barcode",
    (code) => {
      render(
        <ItemTable
          {...baseProps}
          items={[
            makeItem("1", { label_code: code, barcode: "5901234123457" }),
          ]}
        />,
      );

      expect(line()).toContain(code);
      expect(line()).not.toContain("5901234123457");
    },
  );

  it("keeps the thumbnail silent beside the name", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { image_url: "https://example.test/i.png" })]}
      />,
    );

    expect(screen.getByTestId("item-row").querySelector("img")).toHaveAttribute(
      "alt",
      "",
    );
  });
});

describe("ItemTable — low stock speaks in a word", () => {
  it("shows the warning badge below the threshold", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { quantity: "1", min_quantity: 2 })]}
      />,
    );

    expect(screen.getByText("Low")).toBeInTheDocument();
  });

  it("stands before the figure, which keeps the column's right edge", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { quantity: "1", min_quantity: 2 })]}
      />,
    );

    const badge = screen.getByText("Low");
    const cell = badge.closest("td") as HTMLElement;
    const figure = within(cell).getByText("1");

    expect(
      badge.compareDocumentPosition(figure) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("carries no signal when the threshold is set but met", () => {
    const { container } = render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { quantity: "10", min_quantity: 2 })]}
      />,
    );

    expect(screen.queryByText("Low")).toBeNull();
    expect(container.querySelector('[class*="border-dashed"]')).toBeNull();
    expect(container.querySelector('[class*="amber"]')).toBeNull();
  });

  it("carries no signal without a threshold", () => {
    const { container } = render(
      <ItemTable {...baseProps} items={[makeItem("1", { quantity: "1" })]} />,
    );

    expect(screen.queryByText("Low")).toBeNull();
    expect(container.querySelector('[class*="amber"]')).toBeNull();
  });
});

describe("ItemTable — the quantity and the focus ring", () => {
  it("shows a partly used pack as the fraction left, not a whole pack", () => {
    // Rice cooked down by 100 g is 0.9 pack everywhere else in the app.
    render(
      <ItemTable
        {...baseProps}
        items={[
          makeItem("1", {
            quantity: "0.900",
            uom: { symbol: "pack", rounding: "1.000000" } as Item["uom"],
          }),
        ]}
      />,
    );

    expect(screen.getByText("0.9")).toBeInTheDocument();
  });

  it("puts the partial package size under the quantity instead of shifting it", async () => {
    render(
      <ItemTable
        {...baseProps}
        items={[
          makeItem("1", {
            quantity: "0.5",
            uom: {
              id: "3",
              name: "Piece",
              symbol: "pcs",
              category_name: "Unit",
              rounding: "1.000000",
            },
            template: buildItemTemplate({
              weight_value: 200,
              weight_uom_id: "1",
            }),
          }),
        ]}
      />,
    );

    const partial = await screen.findByText("of 200 g");
    expect(partial.parentElement).toHaveClass("flex-col", "items-end");
    expect(partial.previousElementSibling).toHaveClass(
      "flex",
      "items-center",
      "justify-end",
    );
    expect(partial.previousElementSibling).not.toContainElement(partial);
  });

  it("draws the app's focus ring on the name", () => {
    render(<ItemTable {...baseProps} items={[makeItem("1")]} />);

    const row = screen.getByRole("link", { name: "Item 1" });
    expect(row.className).toContain("focus-visible:ring-2");
    expect(row.className).toContain("focus-visible:ring-ring");
    expect(row.className).toContain("focus-visible:outline-none");
  });
});

/**
 * Six rows out of 584 records is a viewer, not a list. The row had grown a
 * `py-4` cell around a 48px thumbnail; UI_GUIDELINES §14.1a fixes the budget,
 * and the hairline redesign compacts the row further to `py-2`.
 */
describe("ItemTable — row density", () => {
  it("keeps the desktop row inside its height budget", () => {
    render(<ItemTable {...baseProps} items={[makeItem("1")]} />);

    const cells = screen.getByTestId("item-row").querySelectorAll("td");
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(cell.className).toContain("py-2");
      expect(cell.className).not.toContain("py-4");
    }
  });

  it("shows the serial number that tells one row from the next", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[
          makeItem("1", { name: "Rack 42U", serial_number: "SN-483699" }),
          makeItem("2", { name: "Rack 42U", serial_number: "SN-891149" }),
        ]}
      />,
    );

    expect(screen.getByText("SN-483699")).toBeInTheDocument();
    expect(screen.getByText("SN-891149")).toBeInTheDocument();
  });
});

/**
 * The storage link was an `<a>` with a working `href` that still did nothing
 * when clicked. Storage paths are long, so the inline link wrapped onto two
 * lines; the two line boxes left an interline gap down the middle of its
 * bounding box, and the centre of that box — where a reader aims, and where
 * `elementFromPoint` lands — resolved to the `<td>` instead of the link.
 * One line is one box with no hole in it. jsdom has no layout, so the
 * regression is guarded at its cause: the classes that forbid the wrap.
 */
describe("ItemTable — the storage cell is one click target", () => {
  const storages = [
    { id: "site-1", name: "Main Warehouse", parent_id: null },
    { id: "bay-3", name: "Bay 3", parent_id: "site-1" },
  ] as never;

  const renderWithStorage = () =>
    render(
      <ItemTable
        {...baseProps}
        storages={storages}
        items={[makeItem("1", { location_id: "bay-3" })]}
      />,
    );

  it("keeps the link a single box, and lets the road to the leaf wrap", () => {
    renderWithStorage();

    const link = screen.getByRole("link", { name: /Main Warehouse/ });
    expect(link.className).toContain("block");
    const parents = screen.getByTestId("item-location-parents");
    expect(parents).toHaveClass("line-clamp-2", "break-words");
    expect(parents).not.toHaveClass("truncate");
    // `block` overrides the display the clamp needs, and the road then
    // stacks as tall as it likes.
    expect(parents).not.toHaveClass("block");
  });

  it("drops levels from the middle of a road longer than its two lines", () => {
    // jsdom has no layout: two lines of twenty characters stand in for one.
    const height = vi
      .spyOn(Element.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: Element) {
        return Math.ceil((this.textContent ?? "").length / 20) * 16;
      });
    const room = vi
      .spyOn(Element.prototype, "clientHeight", "get")
      .mockReturnValue(32);
    const names = ["Main Warehouse", "Cold Storage", "North Room", "Rack 7"];
    render(
      <ItemTable
        {...baseProps}
        storages={[...names, "Bin 4"].map((name, i) =>
          makeStorageSummary({
            id: `p${i}`,
            name,
            parent_id: i ? `p${i - 1}` : null,
          }),
        )}
        items={[makeItem("1", { location_id: "p4" })]}
      />,
    );

    expect(screen.getByTestId("item-location-parents").textContent).toBe(
      "Main Warehouse › … › North Room › Rack 7",
    );
    expect(screen.getByRole("link", { name: /Bin 4/ })).toHaveAttribute(
      "title",
      [...names, "Bin 4"].join(" › "),
    );
    height.mockRestore();
    room.mockRestore();
  });

  it("names the partner a place stands at beside its leaf", () => {
    // The goods at a café's place are counted, but offered to nobody else:
    // a bare path would read as one's own shelf.
    render(
      <ItemTable
        {...baseProps}
        storages={[
          makeStorageSummary({ id: "site", name: "Magazyn" }),
          makeStorageSummary({
            id: "stall",
            name: "Stoisko",
            parent_id: "site",
            at_partner_name: "Lipowa",
          }),
        ]}
        items={[makeItem("1", { location_id: "stall" })]}
      />,
    );

    expect(screen.getByText("Stoisko · at Lipowa")).toBeVisible();
    // Room for the partner's name, so it does not stack a word to a line.
    expect(screen.getByRole("link", { name: /Stoisko/ })).toHaveClass(
      "min-w-56",
    );
  });

  it("keeps a long partner name to two lines, and the whole name in the title", () => {
    // QA: "Stoisko · u partnera <long name>" wrapped to five lines at 1920 px
    // and seven at 1440 px, pushing the row apart. The tooltip still names the
    // partner in full.
    const partner = "Jogurt naturalny QA Sp. z o.o. oddział w Białymstoku";
    render(
      <ItemTable
        {...baseProps}
        storages={[
          makeStorageSummary({ id: "site", name: "Magazyn" }),
          makeStorageSummary({
            id: "stall",
            name: "Stoisko",
            parent_id: "site",
            at_partner_name: partner,
          }),
        ]}
        items={[makeItem("1", { location_id: "stall" })]}
      />,
    );

    const leaf = screen.getByText(`Stoisko · at ${partner}`);
    expect(leaf).toHaveClass("line-clamp-2");
    expect(screen.getByRole("link", { name: /Stoisko/ })).toHaveAttribute(
      "title",
      `Magazyn › Stoisko · at ${partner}`,
    );
  });

  it("prints the leaf of a long path uncut, whatever the cell's width", () => {
    // Twelve records of one product on twelve shelves differ only in the
    // last segment. Cutting the path at its end printed twelve identical rows.
    render(
      <ItemTable
        {...baseProps}
        storages={
          [
            { id: "site", name: "Pantry Building", parent_id: null },
            { id: "zone", name: "Dry Goods", parent_id: "site" },
            { id: "shelf", name: "Shelf A - Bottom", parent_id: "zone" },
          ] as never
        }
        items={[makeItem("1", { location_id: "shelf" })]}
      />,
    );

    const link = screen.getByRole("link", {
      name: /Shelf A - Bottom.*Pantry Building › Dry Goods/,
    });
    const leaf = screen.getByText("Shelf A - Bottom");
    expect(link).toContainElement(leaf);
    expect(leaf.className).not.toContain("truncate");
    expect(
      leaf.compareDocumentPosition(
        screen.getByText("Pantry Building › Dry Goods"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Pantry Building › Dry Goods")).toHaveClass(
      "line-clamp-2",
    );
  });

  it("gives a long product name two lines of whatever room the column has", () => {
    renderWithStorage();

    const name = screen.getByTestId("item-name");
    expect(name).toHaveClass("line-clamp-2");
    expect(name).not.toHaveClass("truncate");
    expect(name.closest("div.min-w-0")).not.toHaveClass("max-w-xs");
  });

  it("centres the product name in the row it shares with its brand", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[makeItem("1", { brand: "Acme" } as Partial<Item>)]}
      />,
    );

    expect(screen.getByRole("link", { name: "Item 1" })).toHaveClass(
      "self-center",
    );
  });

  it("reads as a link before anyone hovers it", () => {
    renderWithStorage();

    // `hover:underline` alone is no affordance on a screen with no pointer,
    // and no affordance at all for a reader who never hovers to find out.
    const link = screen.getByRole("link", { name: /Main Warehouse/ });
    expect(link.className).toMatch(/(^|\s)underline(\s|$)/);
  });

  it("opens the storage, not a filter of the list it is already on", () => {
    renderWithStorage();

    // Narrowing this list to that storage made the link dead exactly where it
    // is most likely to be pressed: on the narrowed list, where every row
    // names the same place and the destination is the page already shown.
    const link = screen.getByRole("link", { name: /Main Warehouse/ });
    expect(link).toHaveAttribute("href", "/inventory/locations/bay-3");
  });

  it("names the link with the words on screen, leaf first, and hints the whole path", () => {
    renderWithStorage();

    // An `aria-label` spelling the path root-first left the visible "Bay 3"
    // out of the name's start order (axe: label-content-name-mismatch).
    const link = screen.getByRole("link", { name: /^Bay 3\s*Main Warehouse$/ });
    expect(link).not.toHaveAttribute("aria-label");
    expect(link).toHaveAttribute("title", "Main Warehouse › Bay 3");
  });

  /**
   * A used-up record is filed under the virtual Consumed place. That name says
   * nothing to the reader, and a unit added there is refused by the server, so
   * the row says what happened and offers no "+".
   */
  describe("ItemTable — the used-up row", () => {
    const renderUsedUp = () =>
      render(
        <ItemTable
          {...baseProps}
          storages={
            [
              { id: "site-1", name: "Main Warehouse", parent_id: null },
              {
                id: "consumed-1",
                name: "Consumed (Virtual)",
                parent_id: null,
                usage: "customer",
              },
            ] as never
          }
          items={[makeItem("1", { location_id: "consumed-1" })]}
        />,
      );

    it("says used up, not the system place's name, nor Unknown", () => {
      renderUsedUp();

      expect(screen.getByText("Out of stock")).toBeInTheDocument();
      expect(screen.queryByText("Consumed (Virtual)")).not.toBeInTheDocument();
      expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
    });

    it("names the shelf the record left", () => {
      render(
        <ItemTable
          {...baseProps}
          storages={[
            makeStorageSummary({ id: "site-1", name: "Main Warehouse" }),
            makeStorageSummary({
              id: "consumed-1",
              name: "Consumed (Virtual)",
              usage: "customer",
            }),
          ]}
          items={[
            makeItem("1", {
              quantity: "0",
              location_id: "consumed-1",
              metadata: { emptied_from: "site-1" },
            }),
          ]}
        />,
      );

      expect(screen.getByText("Out of stock")).toBeInTheDocument();
      expect(
        screen.getByText("Previously: Main Warehouse"),
      ).toBeInTheDocument();
    });

    it("names a thrown-away record as a loss, not as consumed", () => {
      render(
        <ItemTable
          {...baseProps}
          storages={[
            makeStorageSummary({
              id: "loss-1",
              name: "Inventory Loss (Virtual)",
              usage: "inventory",
            }),
          ]}
          items={[makeItem("1", { location_id: "loss-1" })]}
        />,
      );

      expect(screen.getByText("Inventory loss")).toBeInTheDocument();
      expect(screen.queryByText("Out of stock")).toBeNull();
    });
  });

  it("offers no nameless link while the places are on their way", () => {
    render(
      <ItemTable
        {...baseProps}
        storages={undefined}
        items={[makeItem("1", { location_id: "bay-3" })]}
      />,
    );

    // There is no name to link with yet: a link with an empty name reads to
    // a screen reader as "link" and nothing more.
    expect(
      document.querySelector('a[href="/inventory/locations/bay-3"]'),
    ).toBeNull();
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  it("puts the full path in `title`, which truncation may take from the label", () => {
    renderWithStorage();

    const link = screen.getByRole("link", { name: /Main Warehouse/ });
    expect(link).toHaveAttribute("title", "Main Warehouse › Bay 3");
  });
});

/**
 * A quantity with no unit is not a quantity.
 *
 * 2661 of 3243 products in this database record no unit of measure, so the
 * column was a wall of bare numbers. Printing nothing was meant to avoid
 * inventing "pcs" for a product that has no unit — but "10" with nothing
 * after it does not stop a reader assuming pieces, it only moves the
 * invention off the screen and into their head. The slot now always says
 * something: the symbol, or the mark this product uses for a value it does
 * not have.
 */
describe("ItemTable — the unit slot is never empty", () => {
  /** The cell holding the quantity, found by content rather than by index:
   *  module contributors and the date columns move the position around. */
  const quantityCell = () => {
    const row = screen.getByTestId("item-row");
    const num = row.querySelector(".tabular-nums");
    return num?.closest("td");
  };

  it("marks a quantity whose unit is unknown", () => {
    render(<ItemTable {...baseProps} items={[makeItem("1")]} />);

    expect(quantityCell()?.textContent).toContain("—");
  });

  it("prints the symbol when the product has one", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[
          makeItem("1", {
            uom: { id: "u1", symbol: "kg", name: "kilogram" },
          } as never),
        ]}
      />,
    );

    expect(quantityCell()?.textContent).toMatch(/kg/i);
    expect(quantityCell()?.textContent).not.toContain("—");
  });
});

describe("ItemTable — an account that cannot write", () => {
  it("offers no rows to select, as nothing could be done with them", () => {
    render(
      <ItemTable {...baseProps} canWrite={false} items={[makeItem("1")]} />,
    );

    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(document.querySelectorAll("colgroup col")).toHaveLength(
      document.querySelectorAll("thead th").length,
    );
    expect(document.querySelectorAll("tbody td")).toHaveLength(
      document.querySelectorAll("thead th").length,
    );
  });
});

describe("ItemTable — an opened package", () => {
  it("is marked, so it does not read like the sealed row beside it", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[
          makeItem("1"),
          makeItem("2", { metadata: { opened: { at: "2026-12-01" } } }),
        ]}
      />,
    );

    expect(screen.getAllByText("Opened")).toHaveLength(1);
  });
});

describe("ItemTable — two batches of one product", () => {
  it("names the batch each row holds", () => {
    render(
      <ItemTable
        {...baseProps}
        items={[
          makeItem("1", { lot_name: "B-1" }),
          makeItem("2", { lot_name: "B-2" }),
          makeItem("3", { lot_name: "SN-1", serial_number: "SN-1" }),
        ]}
      />,
    );

    expect(screen.getByText("batch B-1")).toBeInTheDocument();
    expect(screen.getByText("batch B-2")).toBeInTheDocument();
    // A serial number is its own batch and is marked already.
    expect(screen.queryByText("batch SN-1")).not.toBeInTheDocument();
  });
});

describe("ItemTable — a long list scrolled with the page", () => {
  const ROW_HEIGHT = 100;
  const items = Array.from({ length: 60 }, (_, i) => makeItem(String(i)));
  const spacerAbove = (container: HTMLElement) =>
    parseInt(
      container.querySelector<HTMLElement>('tbody tr[aria-hidden="true"]')!
        .style.height,
      10,
    );

  // jsdom has no layout: every drawn row reports one height, and the list
  // starts at the top of the page, so it moves up as the page scrolls.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
      ROW_HEIGHT,
    );
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ top: -window.scrollY }) as DOMRect,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.scrollY = 0;
  });

  it("stands in for the rows scrolled past with the height they had", async () => {
    const { container } = render(<ItemTable {...baseProps} items={items} />);

    window.scrollY = 3000;
    fireEvent.scroll(window);

    await waitFor(() =>
      expect(screen.queryByText("Item 0")).not.toBeInTheDocument(),
    );
    // "Item 34" is the row at index 34: that many stand above it.
    const [firstDrawn] = screen.getAllByTestId("item-name");
    const first = Number(firstDrawn.textContent!.replace("Item ", ""));
    expect(spacerAbove(container)).toBe(first * ROW_HEIGHT);
  });
});
