import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import { render } from "@/test/utils";
import { ShoppingListItemCard } from "./ShoppingListItemCard";
import { ShoppingListRows } from "./ShoppingListRows";
import type { ShoppingListItem } from "@/modules/shopping_lists/types/shopping";
import { withLanguage } from "@/test/mocks/i18n";

const unitsRead = vi.hoisted(() => ({ failed: false }));
vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => ({
    data: unitsRead.failed
      ? undefined
      : [
          { id: "uom-pcs", name: "Piece", symbol: "pcs" },
          { id: "uom-g", name: "Gram", symbol: "g" },
        ],
    isError: unitsRead.failed,
  }),
}));

vi.mock("@/modules/settings/hooks/useOrganization", () => ({
  useOrganization: () => ({ data: { currency: "PLN" } }),
}));

const noop = vi.fn();

const baseItem: ShoppingListItem = {
  id: "li-1",
  shopping_list_id: "list-1",
  item_id: null,
  category_id: null,
  template_id: null,
  name: "Ciecierzyca w puszce",
  quantity: "800",
  uom_id: "uom-g",
  uom: { id: "uom-g", name: "Gram", symbol: "g", rounding: "1" },
  notes: null,
  estimated_price: null,
  priority: 0,
  source: "meal_plan",
  is_purchased: false,
  purchased_at: null,
  purchased_by: null,
  created_at: "2026-08-28T00:00:00Z",
  updated_at: "2026-08-28T00:00:00Z",
};

const renderCard = (item: ShoppingListItem) =>
  render(<ShoppingListItemCard item={item} onToggle={noop} onDelete={noop} />);

describe("ShoppingListItemCard — the service-composed note", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    unitsRead.failed = false;
  });

  it("falls back to the stored note instead of printing quantities without units when the units failed", () => {
    unitsRead.failed = true;
    renderCard({
      ...baseItem,
      notes: "Check stock: 7 pcs in stock, recipe needs 800 g",
      note_data: {
        check_stock: {
          available_qty: 7,
          available_uom_id: "uom-pcs",
          required_qty: 800,
          required_uom_id: "uom-g",
        },
      },
    });

    expect(
      screen.getByText("Check stock: 7 pcs in stock, recipe needs 800 g"),
    ).toBeInTheDocument();
  });

  it("re-composes the check-stock note in the reader's language, units translated", async () => {
    await withLanguage("pl", () => {
      renderCard({
        ...baseItem,
        note_data: {
          check_stock: {
            available_qty: 7,
            available_uom_id: "uom-pcs",
            required_qty: 800,
            required_uom_id: "uom-g",
          },
        },
      });

      // "pcs" of the generation run must not leak into the Polish sentence.
      expect(
        screen.getByText(
          "Sprawdź stan: 7 szt. na stanie, przepis wymaga 800 g",
        ),
      ).toBeInTheDocument();
    });
  });

  it("writes the note's quantities with the reader's decimal separator and keeps a zero", async () => {
    await withLanguage("pl", () => {
      renderCard({
        ...baseItem,
        note_data: {
          check_stock: {
            available_qty: 0,
            available_uom_id: "uom-pcs",
            required_qty: 0.75,
            required_uom_id: "uom-g",
          },
        },
      });

      expect(
        screen.getByText(
          "Sprawdź stan: 0 szt. na stanie, przepis wymaga 0,75 g",
        ),
      ).toBeInTheDocument();
    });
  });

  it("composes every note part in English with the same structured data", async () => {
    renderCard({
      ...baseItem,
      note_data: {
        needed_by: "2026-09-01",
        check_stock: {
          available_qty: 7,
          available_uom_id: "uom-pcs",
          required_qty: 800,
          required_uom_id: "uom-g",
        },
        matched_by_name: "Chickpeas in a can",
      },
    });

    expect(
      screen.getByText(/Check stock: 7 pcs\. in stock/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Needed by:/)).toBeInTheDocument();
    expect(
      screen.getByText(/Matched by name to "Chickpeas in a can"/),
    ).toBeInTheDocument();
  });

  it("writes the needed-by date the way every other date of the app reads", () => {
    renderCard({
      ...baseItem,
      note_data: { needed_by: "2026-09-01" },
    });

    expect(screen.getByText("Needed by: Sep 1, 2026")).toBeInTheDocument();
  });

  it("names the purchase order a line went to in the reader's language, beside the line's own note", async () => {
    await withLanguage("pl", () => {
      renderCard({
        ...baseItem,
        source: "manual",
        notes: "niebieski karton",
        note_data: { converted_to_po: "PO/2026/001" },
      });

      expect(
        screen.getByText("niebieski karton · Na zamówieniu PO/2026/001"),
      ).toBeInTheDocument();
    });
  });

  it("adds the purchase order to the composed parts, not to their fallback", () => {
    renderCard({
      ...baseItem,
      notes: "Needed by: 9/1/2026",
      note_data: { needed_by: "2026-09-01", converted_to_po: "PO/2026/001" },
    });

    expect(
      screen.getByText(/^Needed by: .* · On purchase order PO\/2026\/001$/),
    ).toBeInTheDocument();
  });

  // "For recipe: Chicken fried rice" was written in the language of whoever
  // pressed the button and read English in a Polish kitchen.
  it("names the recipe a line came from in the reader's language", async () => {
    await withLanguage("pl", () => {
      renderCard({
        ...baseItem,
        source: "recipe",
        notes: "For recipe: Chicken fried rice",
        note_data: { for_recipe: "Chicken fried rice" },
      });

      expect(
        screen.getByText("Do przepisu: Chicken fried rice"),
      ).toBeInTheDocument();
      expect(screen.queryByText(/For recipe/)).not.toBeInTheDocument();
    });
  });

  it("re-tells a recipe note stored before the recipe travelled as data", async () => {
    await withLanguage("de", () => {
      renderCard({
        ...baseItem,
        source: "recipe",
        notes: "For recipe: Chicken fried rice",
      });

      expect(
        screen.getByText("Für Rezept: Chicken fried rice"),
      ).toBeInTheDocument();
    });
  });

  it("prints the composed fallback when the line carries no structured data", () => {
    renderCard({ ...baseItem, notes: "Best from local store" });

    expect(screen.getByText("Best from local store")).toBeInTheDocument();
  });
});

describe("ShoppingListItemCard — the unit the line actually has", () => {
  it("says nothing about a unit the line does not carry", () => {
    // An ingredient a recipe records without a measure reaches the list with
    // uom_id null. The card printed "pcs" for it, putting back the unit the
    // service had deliberately stopped borrowing from the product.
    renderCard({ ...baseItem, quantity: "2", uom_id: null, uom: null });

    // The number alone: no unit, and no dash standing in for one.
    expect(screen.getByText(/^2$/)).toBeInTheDocument();
    expect(screen.queryByText(/—/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\bpcs\b/)).not.toBeInTheDocument();
  });

  it("shows the places the unit allows, not the column's padding", () => {
    renderCard({
      ...baseItem,
      quantity: "1",
      uom_id: "uom-pcs",
      uom: {
        id: "uom-pcs",
        name: "Piece",
        symbol: "pcs",
        rounding: "1.000000",
      },
    });

    expect(screen.getByText(/^1\s+pcs\.$/)).toBeInTheDocument();
  });
});

describe("ShoppingListItemCard — row actions name their row", () => {
  // Every line had a "Toggle purchased" and a "Delete" with nothing telling
  // them apart: a screen reader listing the buttons heard the same two
  // names once per line.
  it("keeps a long line name readable beside its tick", () => {
    const long = "N".repeat(80);
    renderCard({ ...baseItem, name: long });

    expect(screen.getByText(long)).toHaveClass("row-name");
  });

  it("names the line in its tick and its delete button", () => {
    renderCard(baseItem);

    expect(
      screen.getByRole("button", {
        name: "Bought: Ciecierzyca w puszce",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete Ciecierzyca w puszce" }),
    ).toBeInTheDocument();
  });
});

describe("the tick of a line on a phone", () => {
  it.each([false, true])("is a 20px circle, bought: %s", (is_purchased) => {
    renderCard({ ...baseItem, name: "Milk", is_purchased });

    const tick = screen.getByRole("button", { name: /: Milk$/ });
    expect(tick.querySelector("svg")).toHaveClass(
      "max-md:size-5",
      "max-md:stroke-[1.75]",
    );
  });
});

describe.each([
  ["en", "Bought: Milk", "To buy: Milk"],
  ["pl", "Kupione: Milk", "Do kupienia: Milk"],
  ["de", "Gekauft: Milk", "Zu kaufen: Milk"],
  ["fr", "Acheté : Milk", "À acheter : Milk"],
  ["es", "Comprado: Milk", "Por comprar: Milk"],
  ["pt", "Comprado: Milk", "A comprar: Milk"],
] as const)("the tick of a line in %s", (language, bought, toBuy) => {
  const card = (item: ShoppingListItem, canWrite: boolean) => (
    <ShoppingListItemCard
      item={item}
      canWrite={canWrite}
      onToggle={noop}
      onDelete={noop}
    />
  );
  const row = (item: ShoppingListItem, canWrite: boolean) => (
    <ShoppingListRows
      pending={item.is_purchased ? [] : [item]}
      purchased={item.is_purchased ? [item] : []}
      canWrite={canWrite}
      recipesEnabled={false}
      onToggle={noop}
      onDelete={noop}
      onAdd={noop}
    />
  );

  it.each([
    ["card", card],
    ["row", row],
  ])("keeps one name on a %s and says its state apart", async (_, draw) => {
    await withLanguage(language, () => {
      for (const is_purchased of [false, true]) {
        const { unmount } = render(
          draw({ ...baseItem, name: "Milk", is_purchased }, true),
        );
        expect(screen.getByRole("button", { name: bought })).toHaveAttribute(
          "aria-pressed",
          String(is_purchased),
        );
        unmount();
      }
    });
  });

  it.each([
    ["card", card],
    ["row", row],
  ])(
    "says on a %s that cannot be ticked whether it is bought",
    async (_, draw) => {
      await withLanguage(language, () => {
        for (const is_purchased of [false, true]) {
          const { unmount } = render(
            draw({ ...baseItem, name: "Milk", is_purchased }, false),
          );
          expect(
            screen.getByRole("img", { name: is_purchased ? bought : toBuy }),
          ).toBeInTheDocument();
          unmount();
        }
      });
    },
  );
});
