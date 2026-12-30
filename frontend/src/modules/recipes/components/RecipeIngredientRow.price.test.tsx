import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { withLanguage } from "@/test/mocks/i18n";
import RecipeIngredientRow, {
  type IngredientDraft,
} from "./RecipeIngredientRow";
import type { Uom, UomCategory } from "@/types";

// The line's own unit picker is not what these tests read; the price's unit
// select is.
vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: () => <div data-testid="uom-select" />,
}));
const unit = (
  id: string,
  symbol: string,
  category_id: string,
  factor: string,
): Uom => ({
  id,
  category_id,
  name: symbol,
  symbol,
  factor,
  is_reference: factor === "1",
  is_system: true,
  rounding: "0.001",
});
const catalogue = vi.hoisted(() => ({
  categories: [] as UomCategory[],
}));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useFlatUoms: () => ({
    data: catalogue.categories.flatMap((c) => c.uoms ?? []),
    isError: false,
  }),
  useUoms: () => ({ data: catalogue.categories, isError: false }),
}));
catalogue.categories = [
  {
    id: "weight",
    name: "Weight",
    uoms: [
      unit("u-g", "g", "weight", "1"),
      unit("u-kg", "kg", "weight", "1000"),
    ],
  },
];
const organization = vi.hoisted(() => ({
  currency: "PLN" as string | undefined,
}));
vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => organization.currency,
}));
vi.mock("./ExclusionToggle", () => ({ ExclusionToggle: () => null }));
vi.mock("./AllergenPicker", () => ({ AllergenPicker: () => null }));

const curingSalt: IngredientDraft = {
  sort_order: 0,
  _key: 1,
  name: "Curing salt",
  quantity: "220",
  uom_id: "u-g",
  uom_symbol: "g",
  calories_kcal_per_100g: "",
  price: "",
  price_uom_id: null,
  is_optional: false,
  is_spice: false,
  picking_skip: null,
  template_id: null,
  allergens: [],
};

/** The row inside a parent that keeps what the row reports, as the form does. */
function Form({
  initial,
  onUpdate,
}: {
  initial: IngredientDraft;
  onUpdate: (field: string, value: unknown) => void;
}) {
  const [ing, setIng] = useState(initial);
  return (
    <RecipeIngredientRow
      ing={ing}
      idx={0}
      errors={{}}
      onUpdate={(_key, field, value) => {
        onUpdate(field, value);
        setIng((prev) => ({ ...prev, [field]: value }));
      }}
      onRemove={vi.fn()}
      onNameBlur={vi.fn()}
    />
  );
}

async function renderRow(ing: Partial<IngredientDraft> = {}) {
  const onUpdate = vi.fn();
  render(<Form initial={{ ...curingSalt, ...ing }} onUpdate={onUpdate} />);
  // The price lives behind the row's "more options" disclosure.
  await userEvent.click(screen.getByRole("button", { expanded: false }));
  return onUpdate;
}

/** What the row last reported for a field. */
function last(onUpdate: ReturnType<typeof vi.fn>, field: string) {
  const calls = onUpdate.mock.calls.filter(([f]) => f === field);
  return calls.at(-1)?.[1];
}

describe("RecipeIngredientRow — the price of an ingredient", () => {
  beforeEach(() => {
    organization.currency = "PLN";
  });

  it("takes curing salt at 4 a kilogram on a gram line, per kilogram", async () => {
    const onUpdate = await renderRow();

    await userEvent.type(screen.getByLabelText("Price"), "4");

    expect(last(onUpdate, "price")).toBe("4");
    expect(last(onUpdate, "price_uom_id")).toBe("u-kg");
  });

  it("takes a 20 g bag of allspice bought for 2.50 as 0.125 a gram", async () => {
    const onUpdate = await renderRow({ name: "Allspice", quantity: "3" });

    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Unit bought" }),
      "u-g",
    );
    await userEvent.type(screen.getByLabelText("Price"), "2.50");
    await userEvent.clear(screen.getByLabelText("Amount bought"));
    await userEvent.type(screen.getByLabelText("Amount bought"), "20");

    expect(last(onUpdate, "price")).toBe("0.125");
    expect(last(onUpdate, "price_uom_id")).toBe("u-g");
    expect(screen.getByTestId("price-for-amount-rate")).toHaveTextContent(
      "= PLN 0.125 / g",
    );
  });

  it("shows a stored price per the unit it was quoted in", async () => {
    await renderRow({ price: "4", price_uom_id: "u-kg" });

    expect(screen.getByText("PLN 4.00 / kg")).toBeInTheDocument();
  });

  it("reads a price kept per gram per kilogram, changing nothing stored", async () => {
    const onUpdate = await renderRow({ price: "0.125", price_uom_id: "u-g" });

    expect(screen.getByText("PLN 125.00 / kg")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Price" }));

    expect(screen.getByLabelText("Price")).toHaveValue("125");
    expect(screen.getByRole("combobox", { name: "Unit bought" })).toHaveValue(
      "u-kg",
    );
    expect(onUpdate).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText("Amount bought"));
    await userEvent.type(screen.getByLabelText("Amount bought"), "2");

    expect(last(onUpdate, "price")).toBe("62.5");
    expect(last(onUpdate, "price_uom_id")).toBe("u-kg");
    expect(screen.getByLabelText("Price")).toHaveValue("125");
  });

  it("closes the field with a button that says what it does", async () => {
    await renderRow({ price: "4", price_uom_id: "u-kg" });
    await userEvent.click(screen.getByRole("button", { name: "Price" }));

    const confirm = screen.getByRole("button", {
      name: "Confirm: Curing salt",
    });
    expect(confirm, "a lone tick reads as a ticked box").toHaveTextContent(
      "Confirm",
    );
    await userEvent.click(confirm);

    expect(screen.getByText("PLN 4.00 / kg")).toBeInTheDocument();
  });

  it("opens a stored price in the unit it is read in", async () => {
    await renderRow({ price: "4", price_uom_id: "u-kg" });

    await userEvent.click(screen.getByRole("button", { name: "Price" }));

    expect(screen.getByLabelText("Price")).toHaveValue("4");
    expect(
      screen.getByLabelText("Price"),
      "the price asked to be edited takes the cursor",
    ).toHaveFocus();
    expect(screen.getByRole("combobox", { name: "Unit bought" })).toHaveValue(
      "u-kg",
    );
  });

  it("shows a stored price in the currency it was saved in", async () => {
    await renderRow({
      price: "4",
      price_uom_id: "u-kg",
      price_currency: "EUR",
    });

    expect(screen.getByText("€4.00 / kg")).toBeInTheDocument();
    expect(screen.queryByText(/PLN/)).not.toBeInTheDocument();
  });

  it("names the saved currency and the one a new price takes", async () => {
    const onUpdate = await renderRow({
      price: "4",
      price_uom_id: "u-kg",
      price_currency: "EUR",
    });

    await userEvent.click(screen.getByRole("button", { name: "Price" }));

    expect(
      screen.getByText(
        "The saved price is in EUR. A price entered here is saved in PLN — amounts are not converted.",
      ),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Price"), "5");
    expect(last(onUpdate, "price_currency")).toBe("PLN");
  });

  it("names no currency beside a figure saved in another one", async () => {
    await renderRow({
      price: "4",
      price_uom_id: "u-kg",
      price_currency: "EUR",
    });

    await userEvent.click(screen.getByRole("button", { name: "Price" }));

    const paid = screen.getByLabelText("Price");
    const field = paid.closest<HTMLElement>(".flex-wrap");
    if (!field) throw new Error("the paid field has no wrapping row");
    expect(
      within(field).queryByText(/PLN|zł/),
      "the saved figure is not zloty, so the field must not name it",
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "The saved price is in EUR. A price entered here is saved in PLN — amounts are not converted.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps a saved figure in its own currency when only the amount changes", async () => {
    const onUpdate = await renderRow({
      price: "4",
      price_uom_id: "u-kg",
      price_currency: "EUR",
    });

    await userEvent.click(screen.getByRole("button", { name: "Price" }));
    await userEvent.clear(screen.getByLabelText("Amount bought"));
    await userEvent.type(screen.getByLabelText("Amount bought"), "2");

    expect(last(onUpdate, "price")).toBe("2");
    expect(last(onUpdate, "price_uom_id")).toBe("u-kg");
    expect(
      onUpdate.mock.calls.filter(([field]) => field === "price_currency"),
      "four euro for two kilograms is two euro, not two zloty",
    ).toHaveLength(0);
    expect(screen.getByTestId("price-for-amount-rate")).toHaveTextContent(
      "= €2.00 / kg",
    );
  });

  it("keeps the currency of a three-decimal figure in German too", async () => {
    await withLanguage("de", async () => {
      const onUpdate = await renderRow({
        price: "1.125",
        price_uom_id: "u-kg",
        price_currency: "EUR",
      });

      await userEvent.click(screen.getByRole("button", { name: "Preis" }));
      await userEvent.clear(screen.getByLabelText("Gekaufte Menge"));
      await userEvent.type(screen.getByLabelText("Gekaufte Menge"), "2");

      expect(last(onUpdate, "price")).toBe("0.5625");
      expect(
        onUpdate.mock.calls.filter(([field]) => field === "price_currency"),
      ).toHaveLength(0);
    });
  });

  it("keeps a saved figure in its own currency when only the unit changes", async () => {
    const onUpdate = await renderRow({
      price: "4",
      price_uom_id: "u-kg",
      price_currency: "EUR",
    });

    await userEvent.click(screen.getByRole("button", { name: "Price" }));
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Unit bought" }),
      "u-g",
    );

    expect(last(onUpdate, "price_uom_id")).toBe("u-g");
    expect(
      onUpdate.mock.calls.filter(([field]) => field === "price_currency"),
      "restating the saved four per another unit does not make it zloty",
    ).toHaveLength(0);
  });
});
