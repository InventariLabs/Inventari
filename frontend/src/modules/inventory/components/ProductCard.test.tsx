import "@/modules/shopping_lists/module";
import "@/modules/nutrition/module";
import "@/modules/announcements/module";
import { act } from "react";
import { render, screen, waitFor, within } from "@/test/utils";
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from "vitest";
import { signInWith, signOut } from "@/test/auth";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { withLanguage } from "@/test/mocks/i18n";
import { itemsApi } from "@/lib/api/items";
import {
  mockPhoneViewport,
  mockResizableViewport,
  mockWideViewport,
} from "@/test/viewport";
import { makeStorageSummary } from "@/test/factories/storage";
import ProductCard from "./ProductCard";
import { ItemDetailActions } from "./items/ItemDetailActions";
import type { Item } from "@/types";
import { formatDate } from "@/utils/formatters";
import { buildItem, buildItemCategory } from "@/test/factories/item";

// The card's module slots load lazily. Left to finish on their own they land
// inside whichever test happens to be running, and the console gate fails that
// one with "a suspended resource finished loading inside a test" — so which
// test failed depended on how many synchronous tests ran ahead of it. The
// import only starts when a sheet first renders, so render one here and wait
// for it. The render must stay OUTSIDE act: render() already runs inside an
// outer act scope, and React defers a nested act's work until that outermost
// scope exits, so a card rendered inside this act is still empty when
// dynamicImportSettled() runs, nothing is pending, and unmount() cancels the
// queued render. Rendered outside, the import has started before the wait.
beforeAll(async () => {
  signInWith(["items:read", "items:write", "locations:read"]);
  const { unmount } = render(
    card({ item: { id: "warm-up", name: "Warm-up", quantity: "1" } as Item }),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  unmount();
  signOut();
});

function card({
  item,
  onClose = () => {},
  onEdit = () => {},
  dockFrom,
}: {
  item: Item;
  onClose?: () => void;
  onEdit?: () => void;
  dockFrom?: string;
}) {
  return (
    <ProductCard
      item={item}
      onClose={onClose}
      onEdit={onEdit}
      dockFrom={dockFrom}
    />
  );
}

// Every action in the card changes the record, so it offers none to an
// account that may not — which is a different screen than these tests mean.
beforeEach(() => {
  signInWith(["items:read", "items:write", "locations:read"]);
});
afterEach(() => signOut());

vi.mock("../lib/api", () => ({
  itemsApi: {
    consume: vi
      .fn()
      .mockResolvedValue({ id: "item-1", quantity: 1, is_deleted: false }),
    discard: vi.fn().mockResolvedValue({}),
  },
}));

// The card consumes through this module, which the relative mock above never
// sees. Everything else stays real; only consume is observable here.
vi.mock("@/lib/api/items", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/items")>();
  return {
    ...actual,
    itemsApi: { ...actual.itemsApi, consume: vi.fn() },
  };
});

describe("ProductCard", () => {
  const mockItem = {
    id: "item-1",
    location_id: "storage-1",
    category_id: null,
    name: "Fresh Milk",
    brand: "Mlekovita",
    description: null,
    weight: null,
    uom_id: null,
    uom: null,
    quantity: "2",
    added_date: new Date().toISOString(),
    expiry_date: "2126-12-31",
    freeze_date: null,
    shelf_location: null,
    image_url: null,
    metadata: null,
    is_deleted: false,
    deleted_at: null,
    deletion_reason: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    version: 1,
    barcode: undefined,
    serial_number: null,
  };

  it("names the product as the dialog's title and states its facts", () => {
    render(card({ item: { ...mockItem, barcode: "5900512", lot_name: "B7" } }));

    const dialog = screen.getByRole("dialog", { name: "Fresh Milk" });
    expect(within(dialog).getByText("5900512")).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["Quantity", "Batch", "Expiry date"]);
    // No unit on the item means no unit shown — the UI does not invent one.
    expect(within(dialog).getByText("2")).toBeInTheDocument();
  });

  it("lists no row for what the record does not have", () => {
    render(card({ item: { ...mockItem, expiry_date: null } }));

    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual(
      ["Quantity"],
    );
  });

  it("says the facts in lines on a phone, the batch and the date named", () => {
    mockPhoneViewport();
    render(card({ item: { ...mockItem, lot_name: "B7" } }));

    expect(screen.queryByRole("term")).toBeNull();
    expect(
      screen.getByText(`batch B7 · expires ${formatDate("2126-12-31")}`),
    ).toBeInTheDocument();
  });

  it("shows the opened package's effective expiry instead of the batch date", () => {
    render(
      card({ item: { ...mockItem, effective_expiry_date: "2020-01-02" } }),
    );
    expect(screen.getByText(formatDate("2020-01-02"))).toBeInTheDocument();
    expect(
      screen.queryByText(formatDate("2126-12-31")),
    ).not.toBeInTheDocument();
  });

  /**
   * A card printed the canonical symbol while the list one layer down
   * printed the translated one: "6 pcs" above a row reading "6 SZT.".
   */
  it("writes the unit the way the rest of the interface writes it", async () => {
    await withLanguage("pl", () => {
      render(
        card({
          item: {
            ...mockItem,
            quantity: "6",
            uom: {
              id: "uom-1",
              symbol: "pcs",
              name: "Pieces",
              category_name: "COUNT",
              rounding: "1",
            },
          },
        }),
      );

      expect(screen.getByText(/6\s*szt\./i)).toBeInTheDocument();
      expect(screen.queryByText(/6\s*pcs/)).toBeNull();
    });
  });

  /**
   * "Add to shopping list" came from two places at once: the module's slot
   * contribution and a copy Core kept of the same action.
   */
  it("offers adding to a shopping list once, from the module that owns it", () => {
    render(card({ item: mockItem }));

    expect(
      screen.queryAllByRole("button", { name: /shopping list/i }).length,
    ).toBeLessThanOrEqual(1);
  });

  it("opens the move dialog rather than the edit form", async () => {
    const onEdit = vi.fn();
    render(card({ item: mockItem, onEdit }));

    await userEvent.click(screen.getByRole("button", { name: /^move$/i }));

    expect(
      await screen.findByRole("dialog", { name: /move/i }),
    ).toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("offers a writer every action in words, the destructive one last", () => {
    signInWith(["items:read", "items:write", "items:delete", "locations:read"]);
    render(card({ item: mockItem }));

    const names = within(screen.getByRole("dialog", { name: "Fresh Milk" }))
      .getAllByRole("button")
      .concat(screen.getAllByRole("link"))
      .sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      )
      .map((control) => control.textContent || control.ariaLabel)
      // The shopping list's button is that module's own.
      .filter((name) => !/shopping list/i.test(name ?? ""));
    expect(names).toEqual([
      "Close",
      "Remove 1",
      "Add 1",
      "Move",
      "Set stock alert",
      "Edit",
      "Product details",
      "Delete",
    ]);
    expect(
      screen.getByRole("link", { name: "Product details" }),
    ).toHaveAttribute("href", "/inventory/items/item-1");
  });

  it("opens the stock alert and hands Edit to the list", async () => {
    const onEdit = vi.fn();
    render(card({ item: mockItem, onEdit }));

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(1);

    await userEvent.click(
      screen.getByRole("button", { name: "Set stock alert" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Minimum stock alert" }),
    ).toBeInTheDocument();
  });

  it("asks why before a product is deleted", async () => {
    signInWith(["items:read", "items:write", "items:delete"]);
    render(card({ item: mockItem }));

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Fresh Milk",
    );
  });

  // The remove dialog opens empty for a record counted in grams, so the
  // button that opens it names no amount.
  it("promises one unit only where the remove dialog opens on one", () => {
    render(
      card({
        item: {
          ...mockItem,
          quantity: "800",
          uom_id: "uom-g",
          uom: {
            id: "uom-g",
            name: "g",
            symbol: "g",
            category_name: "Weight",
            rounding: "0.001000",
          },
        },
      }),
    );

    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove 1/ })).toBeNull();
  });

  it("offers a used-up record the way back, and nothing to take", async () => {
    server.use(
      http.get("*/locations", () =>
        HttpResponse.json(
          onePage([
            makeStorageSummary({
              id: "consumed",
              name: "Consumed",
              usage: "customer",
            }),
            makeStorageSummary({ id: "shelf-home", name: "Shelf home" }),
          ]),
        ),
      ),
    );
    render(
      card({
        item: {
          ...mockItem,
          quantity: "0",
          location_id: "consumed",
          metadata: { emptied_from: "shelf-home" },
        },
      }),
    );

    expect(
      await screen.findByRole("button", { name: "Bring back" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Remove 1" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Add 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Move" })).toBeInTheDocument();
    expect(screen.getByText(/Shelf home/)).toBeInTheDocument();
  });

  it.each([
    ["an equipment record", { category: { context_tag: "equipment" } }],
    ["a product carrying a serial number", { serial_number: "SN-ONE-1" }],
  ])("offers no added unit on %s", (_what, fields) => {
    render(card({ item: { ...mockItem, ...fields } as Item }));

    expect(screen.queryByRole("button", { name: "Add 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Move" })).toBeInTheDocument();
  });

  it("offers neither Move without the locations nor Delete without its right", () => {
    signInWith(["items:read", "items:write"]);
    render(card({ item: mockItem }));

    expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  /**
   * "Check out" and "Decommission" both called onViewDetails — a button named
   * after a movement that opened the edit form instead of recording it.
   */
  it("does not offer equipment movements it cannot perform", () => {
    render(
      card({
        item: {
          ...mockItem,
          category: buildItemCategory({
            id: "c1",
            name: "Laptops",
            context_tag: "equipment",
          }),
        },
      }),
    );

    expect(screen.queryByRole("button", { name: /check out/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /decommission/i })).toBeNull();
    // "Return" is the asset page's check-in; a unit added here is not one.
    expect(screen.queryByRole("button", { name: /^return$/i })).toBeNull();
  });

  /**
   * "Remove 1 unit" on a record measured in kilograms took the whole record:
   * a reader who asked for one kilogram lost the two they had. The card and
   * the product page share the hook this asserts through. Reverting the fix
   * makes the expectation below read 2 and fail.
   */
  it("takes one unit when the action says Remove 1 unit", async () => {
    const kgUom = {
      id: "uom-kg",
      symbol: "kg",
      name: "Kilograms",
      category_name: "WEIGHT",
      rounding: "1",
    };
    vi.mocked(itemsApi.consume).mockResolvedValue({
      ...mockItem,
      quantity: "1",
      uom: kgUom,
    } as Item);

    render(card({ item: { ...mockItem, quantity: "2", uom: kgUom } }));

    await userEvent.click(screen.getByRole("button", { name: "Remove 1 kg" }));
    expect(itemsApi.consume).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /^remove/i }),
    );

    await waitFor(() => {
      expect(itemsApi.consume).toHaveBeenCalledWith(
        "item-1",
        1,
        expect.any(String),
        undefined,
        undefined,
      );
    });
  });

  /**
   * A 0.5 kg record cannot give the "1" the button promises: the press ended
   * in "Not enough stock to perform this action". It asks how much, the way
   * the product list does, and sends that amount.
   */
  it("asks how much on a record holding less than one unit", async () => {
    const kgUom = {
      id: "uom-kg",
      symbol: "kg",
      name: "Kilograms",
      category_name: "WEIGHT",
      rounding: "0.001",
    };
    vi.mocked(itemsApi.consume).mockClear();
    vi.mocked(itemsApi.consume).mockResolvedValue({
      ...mockItem,
      quantity: "0",
      uom: kgUom,
    } as Item);

    render(card({ item: { ...mockItem, quantity: "0.5", uom: kgUom } }));

    await userEvent.click(screen.getByRole("button", { name: "Remove 1 kg" }));
    expect(itemsApi.consume).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /^remove/i }),
    );

    await waitFor(() => {
      expect(itemsApi.consume).toHaveBeenCalledWith(
        "item-1",
        expect.closeTo(0.5),
        expect.any(String),
        undefined,
        undefined,
      );
    });
  });

  it("hides Edit from a reader, keeping the reads", () => {
    signInWith(["items:read"]);
    render(card({ item: mockItem }));

    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByText("Product details")).toBeInTheDocument();
  });

  it("says why a reader's card has so few buttons, and where the stock is", async () => {
    signInWith(["items:read"]);
    server.use(
      http.get("*/locations", () =>
        HttpResponse.json(
          onePage([
            { id: "storage-1", name: "Pantry shelf 2", usage: "internal" },
          ]),
        ),
      ),
    );
    render(card({ item: mockItem }));

    expect(await screen.findByText("Pantry shelf 2")).toBeInTheDocument();
    expect(screen.getByText(/view this, not change it/i)).toBeInTheDocument();
  });

  it("adds no read-only sentence for an account that may write", () => {
    render(card({ item: mockItem }));

    expect(screen.queryByText(/view this, not change it/i)).toBeNull();
  });

  /**
   * The card offers an asset the same switched actions as the product
   * page, so it owes the same sentence about why they sound different.
   */
  it("explains an asset's vocabulary above its actions", () => {
    render(
      card({
        item: buildItem({
          ...mockItem,
          category: buildItemCategory({ context_tag: "equipment" }),
        }),
      }),
    );

    expect(screen.getByText(/returned and disposed of/i)).toBeInTheDocument();
  });

  it("adds no such sentence to a product", () => {
    render(card({ item: mockItem }));

    expect(screen.queryByText(/returned and disposed of/i)).toBeNull();
  });
});

/**
 * The card and the product page's header offer one set of actions. The only
 * difference is "Product details": the header stands on that page already.
 */
describe("ProductCard and the product page's header", () => {
  const OF_THE_CARD_ALONE = ["Product details"];
  const record = (fields: Partial<Item> = {}) =>
    buildItem({ id: "item-1", name: "Olive oil", quantity: "3", ...fields });

  const namesIn = (container: HTMLElement) =>
    [...container.querySelectorAll("button, a")]
      .map((control) => control.textContent?.trim() ?? "")
      .filter((name) => name && !/shopping list/i.test(name))
      .sort();

  it.each([
    ["a product", {}],
    ["a used-up record", { quantity: "0" }],
    ["a serial number", { serial_number: "SN-1" }],
    [
      "equipment",
      { category: buildItemCategory({ context_tag: "equipment" }) },
    ],
  ] as const)("offers the same actions for %s", (_what, fields) => {
    signInWith(["items:read", "items:write", "items:delete", "locations:read"]);
    const header = render(
      <ItemDetailActions
        item={record(fields)}
        inVirtualPlace={false}
        onEdit={() => {}}
        onDeleted={() => {}}
      />,
    );
    const inHeader = namesIn(header.container);
    header.unmount();

    render(card({ item: record(fields) }));
    const inCard = namesIn(
      screen.getByRole("dialog", { name: "Olive oil" }),
    ).filter((name) => !OF_THE_CARD_ALONE.includes(name));

    expect(inHeader.length).toBeGreaterThan(1);
    expect(inCard).toEqual(inHeader);
  });
});

/**
 * Beside a list wide enough for both, the card is a panel that leaves the list
 * usable; otherwise it is a sheet over it.
 */
describe("ProductCard — docked or a sheet", () => {
  const record = buildItem({ id: "item-1", name: "Olive oil" });
  const from = "(min-width: 1280px)";

  it("docks without covering the list, and Escape closes it", async () => {
    mockWideViewport(from);
    const onClose = vi.fn();
    render(card({ item: record, onClose, dockFrom: from }));

    const panel = screen.getByRole("dialog", { name: "Olive oil" });
    expect(panel).not.toHaveAttribute("aria-modal");
    expect(panel).toHaveFocus();
    expect(
      document.documentElement.style.getPropertyValue("--dock-width"),
    ).toBe("25rem");

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to a dialog opened from it", async () => {
    mockWideViewport(from);
    const onClose = vi.fn();
    render(card({ item: record, onClose, dockFrom: from }));

    await userEvent.click(
      screen.getByRole("button", { name: "Set stock alert" }),
    );
    await screen.findByRole("dialog", { name: "Minimum stock alert" });
    await userEvent.keyboard("{Escape}");

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Minimum stock alert" }),
      ).toBeNull(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  // Turning a tablet crosses the width: what was typed must outlive it.
  it.each([
    ["docked", "a sheet"],
    ["a sheet", "docked"],
  ])(
    "keeps a dialog of its own when the window turns it from %s to %s",
    async (before, after) => {
      // The card only reads whether its query matches, so one that the test
      // can turn on and off stands for the width it docks from.
      signInWith(["items:read", "items:write", "items:delete"]);
      const setMatching = mockResizableViewport();
      const query = "(max-width: 400px)";
      const panel = () => screen.getByRole("dialog", { name: "Olive oil" });
      const isSheet = () => panel().getAttribute("aria-modal") === "true";
      render(card({ item: record, dockFrom: query }));
      setMatching(before === "docked");

      await userEvent.click(screen.getByRole("button", { name: "Delete" }));
      await userEvent.type(screen.getByLabelText(/notes/i), "Spilled");
      setMatching(after === "docked");
      expect(screen.getByLabelText(/notes/i)).toHaveValue("Spilled");

      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(isSheet()).toBe(after === "a sheet"));
    },
  );

  it("is a modal sheet below that width", () => {
    render(card({ item: record, dockFrom: from }));

    expect(screen.getByRole("dialog", { name: "Olive oil" })).toHaveAttribute(
      "aria-modal",
      "true",
    );
  });
});
