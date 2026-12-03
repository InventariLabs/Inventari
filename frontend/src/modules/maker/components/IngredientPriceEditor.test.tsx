import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryWrapper } from "@/test/queryWrapper";
import { signInWith, signOut } from "@/test/auth";
import type { Uom, UomCategory } from "@/types";
import { IngredientPriceEditor } from "./IngredientPriceEditor";

const setPrice = vi.hoisted(() => vi.fn());

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useSetIngredientPrice: () => ({ mutateAsync: setPrice, isPending: false }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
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
const catalogue = vi.hoisted(() => ({ categories: [] as UomCategory[] }));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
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
  { id: "unit", name: "Unit", uoms: [unit("u-pcs", "pcs", "unit", "1")] },
];

function renderEditor(
  props?: Partial<React.ComponentProps<typeof IngredientPriceEditor>>,
) {
  render(
    <QueryWrapper>
      <IngredientPriceEditor
        templateId="tpl-salt"
        stockUomId="u-kg"
        lineUomId="u-g"
        price={null}
        inUse
        canManage
        {...props}
      />
    </QueryWrapper>,
  );
}

async function typePrice(paid: string) {
  await userEvent.click(screen.getByTestId("maker-ingredient-price-edit"));
  const field = await screen.findByTestId("maker-ingredient-price-input");
  await userEvent.clear(field);
  if (paid) await userEvent.type(field, paid);
  await userEvent.click(screen.getByTestId("maker-ingredient-price-save"));
}

describe("IngredientPriceEditor", () => {
  beforeEach(() => {
    setPrice.mockReset();
    setPrice.mockResolvedValue({
      product_template_id: "tpl-salt",
      unit_price: "0.004",
    });
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  it("types a price for an ingredient the records do not price", async () => {
    renderEditor();
    await typePrice("8.25");

    await waitFor(() =>
      expect(setPrice).toHaveBeenCalledWith({
        templateId: "tpl-salt",
        unitPrice: "8.25",
      }),
    );
  });

  it("saves curing salt at 4 a kilogram, stocked in grams, as 0.004 a gram", async () => {
    // The price is the product's and is held per its stock unit; nobody
    // knows the price of a gram, so it is asked per kilogram and converted.
    renderEditor({ stockUomId: "u-g" });
    await typePrice("4");

    await waitFor(() =>
      expect(setPrice).toHaveBeenCalledWith({
        templateId: "tpl-salt",
        unitPrice: "0.004",
      }),
    );
  });

  it("shows the stored price of a gram as the price of a kilogram", async () => {
    renderEditor({ stockUomId: "u-g", price: "0.004" });

    expect(
      await screen.findByTestId("maker-ingredient-typed-price"),
    ).toHaveTextContent("Typed price: PLN 4.00 / kg");
  });

  it("names the unit the price is per — the stock unit, not the line's", async () => {
    // The line weighs out grams of a product kept in bags: the price typed on
    // the product is per bag, and "/ g" would misstate it twentyfold.
    renderEditor({ stockUomId: "u-pcs", price: "2.5" });

    expect(
      await screen.findByTestId("maker-ingredient-typed-price"),
    ).toHaveTextContent("Typed price: PLN 2.50 / pcs.");
  });

  it("reads the price per the line's unit for a product that names no unit", async () => {
    renderEditor({ stockUomId: null, price: "0.004" });

    expect(
      await screen.findByTestId("maker-ingredient-typed-price"),
    ).toHaveTextContent("Typed price: PLN 4.00 / kg");
  });

  it("clears the price instead of leaving a stale number behind", async () => {
    renderEditor({ price: "8.25" });
    await screen.findByTestId("maker-ingredient-typed-price");
    await typePrice("");

    await waitFor(() =>
      expect(setPrice).toHaveBeenCalledWith({
        templateId: "tpl-salt",
        unitPrice: null,
      }),
    );
  });

  it("says when the typed price is not the one the estimate uses", async () => {
    // The layer and the supplier quote answer first, so a typed price can sit
    // on a product while another number prices the line. Shown plainly, the
    // card read as if the typed price were the cost.
    renderEditor({ price: "8.25", inUse: false });
    expect(
      await screen.findByTestId("maker-ingredient-typed-price-unused"),
    ).toHaveTextContent(/stock cost or supplier price/i);
  });

  it("offers no edit to an account that may not change the formula", () => {
    renderEditor({ canManage: false });
    expect(
      screen.queryByTestId("maker-ingredient-price-edit"),
    ).not.toBeInTheDocument();
  });
});
