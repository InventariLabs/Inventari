import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SuggestedRecipes } from "./SuggestedRecipes";
import type { SuggestedRecipe } from "@/modules/recipes/types/mealplans";

const t = (key: string) => key;

const suggestion = (
  overrides: Partial<SuggestedRecipe> = {},
): SuggestedRecipe => ({
  recipe_id: "r1",
  name: "Pancakes",
  image_url: null,
  prep_time_minutes: null,
  availability_pct: 0.8,
  ingredients_available: 4,
  ingredients_total: 5,
  expiry_urgency_score: 0,
  score: 0.5,
  ...overrides,
});

describe("SuggestedRecipes coverage badge", () => {
  it("writes the ratio the recipe cards write, not a bare percentage", () => {
    // The badge is the ratio the cards write, with a title and an accessible name,
    // so a screen reader says what the number counts.
    render(
      <SuggestedRecipes
        suggestions={[suggestion()]}
        isLoading={false}
        onSelect={vi.fn()}
        t={t}
      />,
    );

    expect(screen.getByText("4/5 in stock")).toBeInTheDocument();
    expect(screen.getByText("4 of 5 in stock")).toBeInTheDocument();
    expect(screen.queryByText("80")).toBeNull();
  });

  it("writes no coverage for a suggestion with nothing to check", () => {
    render(
      <SuggestedRecipes
        suggestions={[
          suggestion({ ingredients_available: 0, ingredients_total: 0 }),
        ]}
        isLoading={false}
        onSelect={vi.fn()}
        t={t}
      />,
    );

    expect(screen.queryByText(/in stock/)).toBeNull();
  });
});

describe("SuggestedRecipes short-dated ingredients", () => {
  it("says what the warning mark means where it stands", () => {
    render(
      <SuggestedRecipes
        suggestions={[suggestion({ expiry_urgency_score: 0.9 })]}
        isLoading={false}
        onSelect={vi.fn()}
        t={t}
      />,
    );

    const label = screen.getByText("recipes:meal_planner.expiry_urgent");
    expect(label.closest(".sr-only")).toBeNull();
  });
});
