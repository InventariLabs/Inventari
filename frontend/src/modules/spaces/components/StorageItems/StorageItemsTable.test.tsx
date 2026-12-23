import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { StorageItemsTable } from "./StorageItemsTable";
import { StorageItemsCards } from "./StorageItemsCards";
import { tFor } from "@/test/mocks/i18n";
import { formatDate } from "@/utils/formatters";
import type { Item } from "@/types";

// Real translator: the two column labels this spec distinguishes are only
// distinguishable if the keys actually resolve.
const t = tFor("locations");

const item: Item = {
  is_deleted: false,
  id: "item-1",
  location_id: "storage-1",
  category_id: null,
  name: "Apple Juice",
  brand: null,
  description: null,
  weight: null,
  quantity: "3",
  added_date: "2026-01-01",
  expiry_date: null,
  freeze_date: null,
  shelf_location: null,
  image_url: null,
  metadata: null,
  created_at: "2026-01-01T00:00:00",
  updated_at: "2026-01-01T00:00:00",
  version: 1,
};

const props = {
  t,
  filteredItems: [item],
  onItemClick: vi.fn(),
  onConsumeItem: vi.fn(),
  onEditItem: vi.fn(),
  onDeleteItem: vi.fn(),
  isConsumePending: false,
  consumePendingId: undefined,
  isDeletePending: false,
  getCategoryName: () => "",
};

describe("taking a unit off at a location", () => {
  it.each([
    ["table", StorageItemsTable],
    ["cards", StorageItemsCards],
  ])("wears the product list's minus icon in the %s", (_view, View) => {
    render(<View {...props} />);
    const button = screen.getByRole("button", { name: "Remove" });
    expect(button.querySelector("svg")).toHaveClass("lucide-circle-minus");
  });
});

describe("StorageItemsTable date column", () => {
  it("keeps the column headings on one line", () => {
    render(<StorageItemsTable {...props} />);
    const heading = screen.getByRole("columnheader", { name: "Expiry" });
    expect(heading.closest("tr")).toHaveClass("whitespace-nowrap");
  });

  it("shows effective expiry on both the table and the phone card", () => {
    const opened = {
      ...item,
      expiry_date: "2026-12-31",
      effective_expiry_date: "2020-01-02",
    };
    render(
      <>
        <StorageItemsTable {...props} filteredItems={[opened]} />
        <StorageItemsCards {...props} filteredItems={[opened]} />
      </>,
    );
    expect(screen.getAllByText(formatDate("2020-01-02"))).toHaveLength(2);
    expect(screen.queryByText(formatDate("2026-12-31"))).toBeNull();
  });
  it("names the date column after freezing where the type freezes", () => {
    render(<StorageItemsTable {...props} behaviorMode="FREEZING" />);

    expect(screen.getByText("Freezing Date")).toBeInTheDocument();
    expect(screen.queryByText("Added")).not.toBeInTheDocument();
  });

  it("names it after adding everywhere else", () => {
    render(<StorageItemsTable {...props} behaviorMode="EXPIRY" />);

    expect(screen.getByText("Added")).toBeInTheDocument();
    expect(screen.queryByText("Freezing Date")).not.toBeInTheDocument();
  });

  it("names it after adding when the location declares no mode", () => {
    render(<StorageItemsTable {...props} />);

    expect(screen.getByText("Added")).toBeInTheDocument();
  });

  it("shows the date the item was added under the 'Added' header", () => {
    render(
      <StorageItemsTable
        {...props}
        filteredItems={[{ ...item, added_date: "2026-03-04" }]}
        behaviorMode="EXPIRY"
      />,
    );

    expect(screen.getByText(formatDate("2026-03-04"))).toBeInTheDocument();
  });

  it("shows the freezing date where the type freezes", () => {
    render(
      <StorageItemsTable
        {...props}
        filteredItems={[
          { ...item, added_date: "2026-03-04", freeze_date: "2026-05-06" },
        ]}
        behaviorMode="FREEZING"
      />,
    );

    expect(screen.getByText(formatDate("2026-05-06"))).toBeInTheDocument();
    expect(
      screen.queryByText(formatDate("2026-03-04")),
    ).not.toBeInTheDocument();
  });

  it("renders a missing freezing date the way the rest of the app does", () => {
    render(
      <StorageItemsTable
        {...props}
        filteredItems={[{ ...item, freeze_date: null }]}
        behaviorMode="FREEZING"
      />,
    );

    expect(screen.getAllByText("-").length).toBeGreaterThan(0);
    expect(screen.queryByText("None")).not.toBeInTheDocument();
  });
});

describe("the location table reads at the products list size", () => {
  it("carries the products list column-header type classes", () => {
    render(<StorageItemsTable {...props} />);

    const header = screen.getByRole("columnheader", { name: "Product" });

    expect(header.closest("tr")).toHaveClass(
      "text-xs",
      "font-medium",
      "uppercase",
      "tracking-wider",
      "text-on-muted",
    );
  });

  it("names the record at the record-name step, not base size", () => {
    render(<StorageItemsTable {...props} />);

    expect(screen.getByText("Apple Juice")).toHaveClass(
      "text-sm",
      "font-semibold",
      "text-on",
    );
  });

  it("shows a partly used pack as the fraction left on the table and card", () => {
    const rice = {
      ...item,
      quantity: "0.900",
      uom: { symbol: "pack", rounding: "1.000000" } as Item["uom"],
    };
    render(
      <>
        <StorageItemsTable {...props} filteredItems={[rice]} />
        <StorageItemsCards {...props} filteredItems={[rice]} />
      </>,
    );

    // The table cell, then the card's one badge: a record prints its amount
    // once on the card, not again on the line that names its category.
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    const amounts: string[] = [];
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent?.trim() ?? "";
      if (/^\d+(\.\d+)?$/.test(text)) amounts.push(text);
    }
    expect(amounts).toEqual(["0.9", "0.9"]);
  });

  it("keeps a long card name readable beside the row's action", () => {
    const long = { ...item, name: "N".repeat(80) };
    render(<StorageItemsCards {...props} filteredItems={[long]} />);

    // The card's name wraps in the room the quantity badge leaves; the
    // class is the shared rule that also lets it break an unbroken run.
    expect(screen.getByText(long.name)).toHaveClass("row-name");
  });

  it("sets the quantity as data with tabular figures", () => {
    render(<StorageItemsTable {...props} />);

    expect(screen.getByText("3")).toHaveClass("text-sm", "tabular-nums");
  });

  it("declares the dates at the data step instead of inheriting", () => {
    render(
      <StorageItemsTable
        {...props}
        filteredItems={[{ ...item, added_date: "2026-03-04" }]}
      />,
    );

    expect(
      screen.getByText(formatDate("2026-03-04")).closest("div"),
    ).toHaveClass("text-xs");
  });

  // Beside the location tree a column each for the category and the shelf
  // pushed the row's actions out of the card.
  it("names the category and the shelf under the product, not in columns", () => {
    render(
      <StorageItemsTable
        {...props}
        getCategoryName={() => "Frozen ready meals"}
        filteredItems={[
          { ...item, shelf_location: "Shelf A" },
          { ...item, id: "item-2", name: "Pear Juice" },
        ]}
      />,
    );

    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual(["Product", "Quantity", "Added", "Expiry", "Actions"]);
    const [shelved, loose] = screen
      .getAllByRole("cell")
      .filter((cell) => cell.textContent?.includes("Juice"));
    expect(shelved).toHaveTextContent("Frozen ready meals");
    expect(shelved).toHaveTextContent("Shelf/Drawer: Shelf A");
    expect(loose).toHaveTextContent("Frozen ready meals");
    expect(loose).not.toHaveTextContent("Shelf/Drawer");
  });
});

/** Answer every `max-width` question as a screen of this width would. */
function screenWide(width: number) {
  window.matchMedia = (query) => ({
    matches: width <= Number(/max-width: (\d+)px/.exec(query)?.[1]),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
}

// jsdom has no layout: whether the table fits is measured in the browser, and
// this says what moves under the name, and that nothing is dropped on the way.
describe("StorageItemsTable beside the location tree", () => {
  let realMatchMedia: typeof window.matchMedia;
  beforeEach(() => {
    realMatchMedia = window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  const dated = {
    ...item,
    added_date: "2026-03-04",
    expiry_date: "2099-12-31",
  };

  it.each([
    [1280, ["Product", "Quantity", "Added", "Expiry", "Actions"]],
    [1279, ["Product", "Quantity", "Actions"]],
    [1024, ["Product", "Quantity", "Actions"]],
    [1023, ["Product", "Actions"]],
  ])("at %ipx keeps every fact and action", (width, columns) => {
    screenWide(width);
    render(<StorageItemsTable {...props} filteredItems={[dated]} />);

    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual(columns);
    const row = screen.getAllByRole("row")[1];
    expect(row).toHaveTextContent(formatDate("2026-03-04"));
    expect(row).toHaveTextContent(formatDate("2099-12-31"));
    // Under the name a figure carries the heading it lost.
    const [name] = screen.getAllByRole("cell");
    expect(name.textContent?.includes("Added:")).toBe(width < 1280);
    expect(name.textContent?.includes("Expiry:")).toBe(width < 1280);
    expect(name.textContent?.includes("Quantity:3")).toBe(width < 1024);
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });
});
