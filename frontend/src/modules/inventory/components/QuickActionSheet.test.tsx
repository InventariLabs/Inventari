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
import QuickActionSheet from "./QuickActionSheet";
import type { Item } from "@/types";
import { formatDate } from "@/utils/formatters";
import { buildItem, buildItemCategory } from "@/test/factories/item";

// The sheet's module slots load lazily. Left to finish on their own they land
// inside whichever test happens to be running, and the console gate fails that
// one with "a suspended resource finished loading inside a test" — so which
// test failed depended on how many synchronous tests ran ahead of it. The
// import only starts when a sheet first renders, so render one here and wait
// for it. The render must stay OUTSIDE act: render() already runs inside an
// outer act scope, and React defers a nested act's work until that outermost
// scope exits, so a sheet rendered inside this act is still empty when
// dynamicImportSettled() runs, nothing is pending, and unmount() cancels the
// queued render. Rendered outside, the import has started before the wait.
beforeAll(async () => {
  signInWith(["items:read", "items:write", "locations:read"]);
  const { unmount } = render(
    <QuickActionSheet
      item={{ id: "warm-up", name: "Warm-up", quantity: "1" } as Item}
      onClose={() => {}}
    />,
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  unmount();
  signOut();
});

// Every action in the sheet changes the record, so the sheet is empty for an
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

// The sheet consumes through this module, which the relative mock above never
// sees. Everything else stays real; only consume is observable here.
vi.mock("@/lib/api/items", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/items")>();
  return {
    ...actual,
    itemsApi: { ...actual.itemsApi, consume: vi.fn() },
  };
});

describe("QuickActionSheet", () => {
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
    expiry_date: "2026-12-31",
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

  it("should render item details and actions", () => {
    render(<QuickActionSheet item={mockItem} onClose={() => {}} />);

    expect(screen.getByText(/Fresh Milk/i)).toBeInTheDocument();
    expect(screen.getByText(/Mlekovita/i)).toBeInTheDocument();
    // No unit on the item means no unit shown — the UI does not invent one.
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("shows the opened package's effective expiry instead of the batch date", () => {
    render(
      <QuickActionSheet
        item={{ ...mockItem, effective_expiry_date: "2020-01-02" }}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(formatDate("2020-01-02"))).toBeInTheDocument();
    expect(
      screen.queryByText(formatDate("2026-12-31")),
    ).not.toBeInTheDocument();
  });

  /**
   * A missing brand is not a value: the sheet prints no line for it, in any
   * language.
   */
  it("prints no line for a brand the product has none of", async () => {
    await withLanguage("pl", () => {
      render(
        <QuickActionSheet
          item={{ ...mockItem, brand: null }}
          onClose={() => {}}
        />,
      );

      expect(screen.getByText(mockItem.name)).toBeInTheDocument();
      expect(screen.queryByText(/marki|brand/i)).toBeNull();
    });
  });

  /**
   * The sheet printed the canonical symbol while the list one layer down
   * printed the translated one: "6 pcs" above a row reading "6 SZT.".
   */
  it("writes the unit the way the rest of the interface writes it", async () => {
    await withLanguage("pl", () => {
      render(
        <QuickActionSheet
          item={{
            ...mockItem,
            quantity: "6",
            uom: {
              id: "uom-1",
              symbol: "pcs",
              name: "Pieces",
              category_name: "COUNT",
              rounding: "1",
            },
          }}
          onClose={() => {}}
        />,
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
    render(<QuickActionSheet item={mockItem} onClose={() => {}} />);

    expect(
      screen.queryAllByRole("button", { name: /shopping list/i }).length,
    ).toBeLessThanOrEqual(1);
  });

  it("asks the page to move the item rather than opening the edit form", async () => {
    const onMove = vi.fn();
    const onViewDetails = vi.fn();
    render(
      <QuickActionSheet
        item={mockItem}
        onClose={() => {}}
        onMove={onMove}
        onViewDetails={onViewDetails}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /^move$/i }));

    expect(onMove).toHaveBeenCalled();
    expect(onViewDetails).not.toHaveBeenCalled();
  });

  /**
   * "Check out" and "Decommission" both called onViewDetails — a button named
   * after a movement that opened the edit form instead of recording it.
   */
  it("does not offer equipment movements it cannot perform", () => {
    render(
      <QuickActionSheet
        item={{
          ...mockItem,
          category: buildItemCategory({
            id: "c1",
            name: "Laptops",
            context_tag: "equipment",
          }),
        }}
        onClose={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: /check out/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /decommission/i })).toBeNull();
    // "Return" is the asset page's check-in; a unit added here is not one.
    expect(screen.queryByRole("button", { name: /^return$/i })).toBeNull();
  });

  /**
   * "Remove 1 unit" on a record measured in kilograms took the whole record:
   * a reader who asked for one kilogram lost the two they had. The sheet and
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

    render(
      <QuickActionSheet
        item={{ ...mockItem, quantity: "2", uom: kgUom }}
        onClose={() => {}}
      />,
    );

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

    render(
      <QuickActionSheet
        item={{ ...mockItem, quantity: "0.5", uom: kgUom }}
        onClose={() => {}}
      />,
    );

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
      );
    });
  });

  it("hides Edit from a reader, keeping the reads", () => {
    // The grid is gated by the hook behind it, but this button was written
    // beside the grid without a question: a reader's shortcut opened the
    // full edit form and met the 403 at Save.
    signInWith(["items:read"]);
    render(<QuickActionSheet item={mockItem} onClose={() => {}} />);

    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByText("Product details")).toBeInTheDocument();
  });

  it("says why a reader's sheet has so few buttons, and where the stock is", async () => {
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
    render(<QuickActionSheet item={mockItem} onClose={() => {}} />);

    expect(await screen.findByText("Pantry shelf 2")).toBeInTheDocument();
    expect(screen.getByText(/view this, not change it/i)).toBeInTheDocument();
  });

  it("adds no read-only sentence for an account that may write", () => {
    render(<QuickActionSheet item={mockItem} onClose={() => {}} />);

    expect(screen.queryByText(/view this, not change it/i)).toBeNull();
  });

  /**
   * The sheet offers an asset the same switched actions as the product
   * page, so it owes the same sentence about why they sound different.
   */
  it("explains an asset's vocabulary above its actions", () => {
    render(
      <QuickActionSheet
        item={buildItem({
          ...mockItem,
          category: buildItemCategory({ context_tag: "equipment" }),
        })}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/returned and disposed of/i)).toBeInTheDocument();
  });

  it("adds no such sentence to a product", () => {
    render(<QuickActionSheet item={mockItem} onClose={() => {}} />);

    expect(screen.queryByText(/returned and disposed of/i)).toBeNull();
  });
});
