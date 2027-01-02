import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { signInWith } from "@/test/auth";
import { renderRouted as render, screen, within } from "@/test/utils";
import type {
  AvailabilityResponse,
  RecipeCatalogItem,
} from "@/modules/maker/types/maker";
import { RecipePhoneRow } from "./RecipePhoneRow";

let availability: AvailabilityResponse | undefined;
vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerRecipeAvailability: () => ({ data: availability }),
}));

const recipe: RecipeCatalogItem = {
  id: "recipe-1",
  output_template_id: "tpl-1",
  name: "Smoked ham",
  output_template_name: "Smoked ham",
  batch_yield_qty: "1",
  is_default: true,
  ingredient_count: 3,
  unit_cost: "5.00",
  uncosted_ingredients: 0,
  last_run_overproduced: false,
  estimated_uncosted_ingredients: 0,
  reference_price: null,
  result: "3.00",
  reference_direction: "SAVINGS",
  stock_qty: "100.0000",
  stock_uom_symbol: "g",
  last_produced_at: "2026-07-01T10:00:00Z",
};

/** Three ingredients, with this many of them short or not comparable. */
function available(
  maxBatches: string | null,
  { short = 0, unknown = 0 } = {},
): AvailabilityResponse {
  return {
    max_batches: maxBatches,
    has_shortage: short > 0,
    has_unknown: unknown > 0,
    ingredients: [0, 1, 2].map((n) => ({
      child_template_id: `ing-${n}`,
      needed: "1",
      available: "1",
      shortage: n < short ? "1" : "0",
      convertible: n >= unknown,
    })),
  };
}

describe("a recipe's row on a phone", () => {
  beforeEach(() => {
    signInWith(["maker:write", "maker:manage"]);
    availability = available("5");
  });

  it("says how much there is and how many batches the ingredients last for", async () => {
    const onProduce = vi.fn();
    render(
      <RecipePhoneRow recipe={recipe} showMain={false} onProduce={onProduce} />,
    );
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent("In stock 100 g");
    expect(row).toHaveTextContent("Ingredients: 3 of 3, enough for 5 batches");
    expect(row).not.toHaveTextContent("Main");
    expect(
      within(row).getByRole("link", { name: "Smoked ham" }),
    ).toHaveAttribute("href", "/maker/recipes/recipe-1");
    await userEvent.click(
      within(row).getByRole("button", { name: "Produce: Smoked ham" }),
    );
    expect(onProduce).toHaveBeenCalledWith(recipe);
  });

  it("says what a unit costs and leaves", () => {
    const row = (over: Partial<RecipeCatalogItem>) => {
      const { unmount } = render(
        <RecipePhoneRow recipe={{ ...recipe, ...over }} showMain={false} />,
      );
      const text =
        screen.queryByTestId("maker-recipe-row-money")?.textContent ?? null;
      unmount();
      return text;
    };
    const none = { unit_cost: null, result: null };

    expect(row({ stock_uom_symbol: "kg" })).toMatch(
      /^Unit cost: 5\.00\s\S+ per kgSavings vs shop price: 3\.00\s\S+ per kg$/,
    );
    // No batch yet: the recipe's own unit, and the word that it is planned.
    expect(
      row({
        ...none,
        estimated_unit_cost: "4.00",
        batch_yield_uom_symbol: "l",
      }),
    ).toMatch(/^Estimated unit cost: 4\.00\s\S+ per l$/);
    expect(row({ uncosted_ingredients: 2, result: null })).toMatch(
      /^Unit cost: —No price on the stock used for 2 ingredients$/,
    );
    expect(row(none)).toBeNull();
  });

  it("says when the ingredients do not make a batch, or cannot be compared", () => {
    availability = available("0", { short: 1 });
    const { rerender } = render(
      <RecipePhoneRow recipe={recipe} showMain={false} />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Ingredients: 2 of 3, not enough for a batch",
    );
    availability = available(null, { unknown: 1 });
    rerender(<RecipePhoneRow recipe={{ ...recipe }} showMain={false} />);
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "1 ingredient cannot be compared",
    );
  });

  it("asks for ingredients instead of making a batch from none", () => {
    render(
      <RecipePhoneRow
        recipe={{ ...recipe, ingredient_count: 0, stock_qty: null }}
        showMain
        onProduce={vi.fn()}
      />,
    );
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent("Main");
    expect(row).not.toHaveTextContent("In stock");
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Add ingredients"]);
  });
});
