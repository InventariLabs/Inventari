import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import RecipeIngredientRow, {
  type IngredientDraft,
} from "./RecipeIngredientRow";
import type { UnitConversion } from "@/modules/recipes/types/nutrition-defaults";
import type { Uom, UomCategory } from "@/types";

const picker = vi.hoisted(() => ({
  alsoOffer: [] as string[] | undefined,
  convertibleTo: undefined as string | string[] | undefined,
}));

vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: (props: {
    alsoOffer?: string[];
    convertibleTo?: string | string[];
  }) => {
    picker.alsoOffer = props.alsoOffer;
    picker.convertibleTo = props.convertibleTo;
    return <div data-testid="uom-select" />;
  },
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
  {
    id: "volume",
    name: "Volume",
    uoms: [unit("u-tbsp", "tbsp", "volume", "14.7868")],
  },
  {
    id: "pinch",
    name: "Pinch",
    uoms: [unit("u-pinch", "pinch", "pinch", "1")],
  },
];

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));
vi.mock("./ExclusionToggle", () => ({ ExclusionToggle: () => null }));
vi.mock("./AllergenPicker", () => ({ AllergenPicker: () => null }));

const FLOUR_TBSP: UnitConversion = {
  id: "c1",
  lang: "pl",
  ingredient_key: "maka zytnia razowa",
  ingredient_name: "Mąka żytnia razowa",
  source_unit: "łyżka",
  source_unit_symbol: "tbsp",
  metric_quantity: "9.500",
  metric_unit: "g",
  category: "dry",
  is_system: false,
  organization_id: null,
};

const SALT_PINCH: UnitConversion = {
  ...FLOUR_TBSP,
  id: "c2",
  ingredient_key: "sol",
  ingredient_name: "Sól",
  source_unit: "szczypta",
  source_unit_symbol: "pinch",
  metric_quantity: "1.000",
};

const draft = (overrides: Partial<IngredientDraft> = {}): IngredientDraft => ({
  _key: 1,
  name: "Mąka żytnia razowa",
  quantity: "2",
  uom_id: "u-tbsp",
  uom_symbol: "tbsp",
  is_optional: false,
  is_spice: false,
  picking_skip: null,
  sort_order: 0,
  calories_kcal_per_100g: "",
  price: "",
  price_uom_id: null,
  allergens: [],
  ...overrides,
});

const renderRow = (
  overrides: Partial<IngredientDraft> = {},
  conversions: UnitConversion[] = [FLOUR_TBSP],
  onUpdate = vi.fn(),
) => {
  render(
    <RecipeIngredientRow
      ing={draft(overrides)}
      idx={0}
      errors={{}}
      onUpdate={onUpdate}
      onRemove={vi.fn()}
      onNameBlur={vi.fn()}
      conversions={conversions}
    />,
  );
  return onUpdate;
};

describe("RecipeIngredientRow — a household measure", () => {
  it("restates two tablespoons of flour as the grams the row states", () => {
    renderRow();

    expect(screen.getByTestId("line-conversion")).toHaveTextContent("≈ 19 g");
  });

  it("offers the measure the table holds for this ingredient", () => {
    renderRow();

    expect(picker.alsoOffer).toEqual(["u-tbsp"]);
  });

  it("offers the household measures generally when the ingredient has no row", () => {
    renderRow({ name: "Cukier" }, [FLOUR_TBSP, SALT_PINCH]);

    expect(picker.alsoOffer).toEqual(["u-tbsp", "u-pinch"]);
    expect(screen.queryByTestId("line-conversion")).not.toBeInTheDocument();
  });

  it("says nothing about a line written in grams", () => {
    renderRow({ uom_id: "u-g", uom_symbol: "g" });

    expect(screen.queryByTestId("line-conversion")).not.toBeInTheDocument();
  });

  it("asks a tablespoon line's price per kilogram through the row's grams", async () => {
    const onUpdate = renderRow();

    await userEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByRole("combobox", { name: "Unit bought" })).toHaveValue(
      "u-kg",
    );

    await userEvent.type(screen.getByLabelText("Price"), "4");

    expect(onUpdate).toHaveBeenCalledWith(1, "price_uom_id", "u-kg");
  });
});
