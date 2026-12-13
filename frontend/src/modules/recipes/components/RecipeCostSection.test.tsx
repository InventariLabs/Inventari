import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import RecipeCostSection from "./RecipeCostSection";

const cost = vi.hoisted(() => ({
  data: {
    recipe_id: "r1",
    servings: 2,
    estimated_cost: null as number | null,
    currency: null as string | null,
    cost_coverage: 0,
    mixed_currencies: false,
    missing_cost_ingredients: [] as string[],
    ingredients: [] as {
      ingredient_name: string;
      quantity: number;
      uom: string;
      estimated_cost: number | null;
      currency: string | null;
      has_price_data: boolean;
      price_source: string;
    }[],
  },
}));

vi.mock("../hooks/useRecipes", () => ({
  useRecipeCost: () => ({
    isLoading: false,
    isFetched: true,
    data: cost.data,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  cost.data.estimated_cost = null;
  cost.data.currency = null;
  cost.data.cost_coverage = 0;
  cost.data.mixed_currencies = false;
  cost.data.missing_cost_ingredients = [];
  cost.data.ingredients = [];
});

describe("RecipeCostSection — a11y", () => {
  it("exposes aria-expanded on the toggle", () => {
    render(<RecipeCostSection recipeId="r1" activeServings={2} />);
    const toggle = screen.getByRole("button", { name: /cost/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});

describe("RecipeCostSection — empty state exit", () => {
  it("offers an edit-recipe shortcut when there is no price data", () => {
    const onEditRecipe = vi.fn();
    render(
      <RecipeCostSection
        recipeId="r1"
        activeServings={2}
        onEditRecipe={onEditRecipe}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /cost/i }));
    const edit = screen.getByRole("button", { name: /edit/i });
    fireEvent.click(edit);
    expect(onEditRecipe).toHaveBeenCalledTimes(1);
  });

  it("hides the shortcut when no handler is provided", () => {
    render(<RecipeCostSection recipeId="r1" activeServings={2} />);
    fireEvent.click(screen.getByRole("button", { name: /cost/i }));
    expect(
      screen.queryByRole("button", { name: /edit/i }),
    ).not.toBeInTheDocument();
  });
});

describe("RecipeCostSection — no total because the prices are in two currencies", () => {
  it("names the mixed currencies rather than saying no price is known", () => {
    cost.data.mixed_currencies = true;
    render(<RecipeCostSection recipeId="r1" activeServings={2} />);
    fireEvent.click(screen.getByRole("button", { name: /cost/i }));

    expect(
      screen.getByText("Prices in mixed currencies"),
      "the lines have prices, in two currencies; none is missing",
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No price data available for this recipe"),
    ).not.toBeInTheDocument();
  });
});
