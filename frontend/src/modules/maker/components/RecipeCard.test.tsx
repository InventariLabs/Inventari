import { describe, it, expect, vi, afterEach } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { RecipeCard } from "./RecipeCard";
import { withLanguage } from "@/test/mocks/i18n";
import type { RecipeCatalogItem } from "@/modules/maker/types/maker";

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerRecipeAvailability: () => ({ data: undefined, isLoading: false }),
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const baseRecipe: RecipeCatalogItem = {
  id: "recipe-1",
  output_template_id: "tpl-1",
  name: "Granola Bars",
  output_template_name: "Granola Bars 500g",
  batch_yield_qty: "1",
  is_default: false,
  ingredient_count: 3,
  unit_cost: "5.00",
  uncosted_ingredients: 0,
  last_run_overproduced: false,
  estimated_uncosted_ingredients: 0,
  reference_price: "8.00",
  result: "3.00",
  reference_direction: "SAVINGS",
  stock_qty: null,
  last_produced_at: null,
};

function renderCard(recipe: RecipeCatalogItem, onProduce = vi.fn()) {
  render(
    <MemoryRouter>
      <RecipeCard recipe={recipe} onProduce={onProduce} />
    </MemoryRouter>,
  );
  return onProduce;
}

afterEach(() => {
  signOut();
});

describe("RecipeCard — the unit-cost line names its number", () => {
  it("says after last run when the recipe has one", () => {
    renderCard(baseRecipe);
    expect(screen.getByText("Unit cost after last batch")).toBeInTheDocument();
    expect(screen.queryByText("Estimated unit cost")).not.toBeInTheDocument();
  });

  it("shows today's estimate, named, when no run ever closed", () => {
    renderCard({
      ...baseRecipe,
      unit_cost: null,
      uncosted_ingredients: 0,
      estimated_unit_cost: "2.50",
      estimated_uncosted_ingredients: 0,
      result: null,
    });

    expect(screen.getByText("Estimated unit cost")).toBeInTheDocument();
    expect(screen.getByText("PLN 2.50")).toBeInTheDocument();
    expect(
      screen.queryByText("Unit cost after last batch"),
    ).not.toBeInTheDocument();
  });

  it("keeps a gram product's unit cost out of whole groszy", () => {
    // A product kept in grams costs a fraction of a grosz per gram; two
    // currency places read that as 0.00, which says the salt is free.
    renderCard({
      ...baseRecipe,
      unit_cost: null,
      uncosted_ingredients: 0,
      estimated_unit_cost: "0.0070",
      estimated_uncosted_ingredients: 0,
      result: null,
    });

    expect(screen.getByText("PLN 0.007")).toBeInTheDocument();
    expect(screen.queryByText("PLN 0.00")).toBeNull();
    expect(screen.queryByText("PLN 0.01")).toBeNull();
  });

  it("does not blame the last run for an estimate's missing rates", () => {
    // An estimate with an unpriced ingredient borrowed the run's warning
    // sentence and spoke of "the last run" — a run that never happened.
    renderCard({
      ...baseRecipe,
      unit_cost: null,
      uncosted_ingredients: 0,
      estimated_unit_cost: "2.50",
      estimated_uncosted_ingredients: 1,
      result: null,
    });

    // No cost per unit from part of a recipe: the card says what is missing.
    expect(screen.getByText("No price for 1 ingredient")).toBeInTheDocument();
    expect(screen.queryByText(/2[.,]50/)).toBeNull();
    expect(screen.queryByText(/in the last run/)).not.toBeInTheDocument();
  });

  it("keeps the bare label and the dash when there is nothing to compute from", () => {
    renderCard({
      ...baseRecipe,
      unit_cost: null,
      uncosted_ingredients: 0,
      estimated_unit_cost: null,
      result: null,
    });

    expect(screen.getByText("Unit cost")).toBeInTheDocument();
  });
});

describe("RecipeCard — a long name", () => {
  it("wraps the recipe name instead of cutting it", () => {
    renderCard({
      ...baseRecipe,
      name: "Sok jabłkowy tłoczony na zimno z sadu pod Warszawą — butelka 0,75 l",
    });

    const heading = screen.getByRole("heading", { name: /Sok jabłkowy/ });
    expect(heading).toHaveClass("break-words");
    expect(heading).not.toHaveClass("truncate");
    expect(screen.getByRole("link", { name: /Sok jabłkowy/ })).not.toHaveClass(
      "truncate",
    );
  });
});

describe("RecipeCard — the unit cost in a narrow card", () => {
  it("has the card's whole width for its label and figure", () => {
    renderCard(baseRecipe);
    const figure = screen.getByText(/Planned unit cost|Unit cost/);
    expect(figure.parentElement).toHaveClass("col-span-2");
  });
});

describe("RecipeCard — a run that made more than planned", () => {
  it("says so under the unit cost after the last run", () => {
    renderCard({ ...baseRecipe, last_run_overproduced: true });
    expect(
      screen.getByTestId("maker-recipe-unit-cost-overproduced").textContent,
    ).toContain("made more than it planned");
  });

  it("says nothing when the last run made what it planned", () => {
    renderCard(baseRecipe);
    expect(
      screen.queryByTestId("maker-recipe-unit-cost-overproduced"),
    ).toBeNull();
  });
});

describe("RecipeCard result display", () => {
  it("renders the savings label for SAVINGS direction", () => {
    renderCard(baseRecipe);
    const resultRow = screen.getByTestId("maker-recipe-card-result");
    expect(resultRow).toHaveTextContent("Savings");
    expect(resultRow).toHaveTextContent("PLN 3.00");
  });

  it("renders the margin label for MARGIN direction", () => {
    renderCard({
      ...baseRecipe,
      result: "1.25",
      reference_direction: "MARGIN",
      stock_uom_symbol: "kg",
    });
    const resultRow = screen.getByTestId("maker-recipe-card-result");
    expect(resultRow).toHaveTextContent("Margin");
    expect(resultRow).toHaveTextContent("PLN 1.25 per kg");
    expect(resultRow).toHaveTextContent(
      "Sale price minus the cost of the last batch",
    );
    expect(screen.getByText("PLN 5.00 per kg")).toBeInTheDocument();
  });

  it("keeps a gram product's result per unit out of whole groszy", () => {
    // 0.0093 zł on each gram is a real margin; the currency's two places
    // read it as 0.01 — a tenth more than the recipe earns.
    renderCard({
      ...baseRecipe,
      unit_cost: "0.0007",
      reference_price: "0.0100",
      result: "0.0093",
    });

    const resultRow = screen.getByTestId("maker-recipe-card-result");
    expect(resultRow).toHaveTextContent("PLN 0.0093");
    expect(resultRow).not.toHaveTextContent("PLN 0.01");
  });

  it("renders nothing when result is null", () => {
    renderCard({ ...baseRecipe, result: null, reference_direction: null });
    expect(
      screen.queryByTestId("maker-recipe-card-result"),
    ).not.toBeInTheDocument();
  });

  it("passes the recipe to onProduce", () => {
    const onProduce = renderCard(baseRecipe);
    fireEvent.click(screen.getByRole("button", { name: "Produce" }));
    expect(onProduce).toHaveBeenCalledWith(baseRecipe);
  });
});

describe("RecipeCard without ingredients", () => {
  const emptyRecipe: RecipeCatalogItem = {
    ...baseRecipe,
    ingredient_count: 0,
    unit_cost: null,
    result: null,
  };

  it("offers adding ingredients instead of producing", () => {
    // Adding ingredients writes the formula — the manager's account.
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderCard(emptyRecipe);
    expect(
      screen.getByTestId("maker-recipe-card-add-ingredients"),
    ).toHaveTextContent("Add ingredients");
    expect(
      screen.queryByRole("button", { name: "Produce" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the produce action once the formula has a line", () => {
    // The floor keeps its action: producing is maker:write, which the
    // ordinary member holds.
    signInWith(["maker:read", "maker:write"]);
    renderCard({ ...emptyRecipe, ingredient_count: 1 });
    expect(screen.getByRole("button", { name: "Produce" })).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-recipe-card-add-ingredients"),
    ).not.toBeInTheDocument();
  });
});

describe("RecipeCard stock figure", () => {
  it("writes the stock number the reader's language writes, separator included", async () => {
    // The catalog's stock figure came raw off the decimal column: an
    // American point in a Polish interface ("1234.5"); the figure still
    // follows the one convention, and it carries the product's unit.
    await withLanguage("pl", () => {
      renderCard({
        ...baseRecipe,
        stock_qty: "1234.5000",
        stock_uom_symbol: "kg",
      });

      expect(screen.getByText("1234,5 kg")).toBeInTheDocument();
      expect(screen.queryByText(/1234\.5/)).not.toBeInTheDocument();
    });
  });

  it("prints the unit the stock is counted in", () => {
    renderCard({ ...baseRecipe, stock_qty: "11.4", stock_uom_symbol: "kg" });

    expect(screen.getByText("11.4 kg")).toBeInTheDocument();
  });
});

describe("RecipeCard stock label", () => {
  it("says the figure is the stock of the output product, not of the BOM", () => {
    // A BOM with no ingredients can still sit next to a product that has
    // units on the shelf; a bare "Stock: 1" read as a claim about the BOM.
    renderCard({ ...baseRecipe, ingredient_count: 0, stock_qty: "1" });

    expect(screen.getByText(/Output in stock:/)).toBeInTheDocument();
  });
});

describe("RecipeCard — the last-production line", () => {
  it("right-aligns the date under the unit cost above it", () => {
    renderCard({
      ...baseRecipe,
      stock_qty: null,
      last_produced_at: new Date().toISOString().slice(0, 10),
    });

    const line = screen.getByText(/Last produced/);
    expect(line).toHaveClass("col-start-2", "text-right");
  });
});

describe("RecipeCard thumbnail", () => {
  it("shows the output product's picture when the product has one", () => {
    renderCard({
      ...baseRecipe,
      output_template_image_url: "https://img.example/granola.png",
    });
    // alt="" — the name beside it already says what it is; the image is
    // presentation, so the role list has no "img" entry.
    const img = screen.getByAltText("");
    expect(img).toHaveAttribute("src", "https://img.example/granola.png");
  });

  it("stays with the flask icon when the product has no picture", () => {
    renderCard(baseRecipe);
    expect(screen.queryByAltText("")).not.toBeInTheDocument();
  });
});

describe("RecipeCard — the product under the name", () => {
  it("names the product a recipe makes under a recipe named otherwise", () => {
    renderCard(baseRecipe);
    expect(screen.getByText("Granola Bars 500g")).toBeInTheDocument();
  });

  it("prints the name once for a recipe named after its product", () => {
    renderCard({
      ...baseRecipe,
      name: "Świeca sojowa",
      output_template_name: "Świeca sojowa",
    });
    expect(screen.getAllByText("Świeca sojowa")).toHaveLength(1);
  });
});
