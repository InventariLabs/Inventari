import { describe, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { mockPhoneViewport, mockResizableViewport } from "@/test/viewport";
import { RecipeDetailActions } from "./RecipeDetailActions";
import type { Recipe } from "../types/core";
import {
  moduleRegistry,
  slotComponent,
  type SlotDataMap,
} from "@/lib/moduleRegistry";

// The cook-for-stock sheet is the maker module's, drawn through the
// `recipe_cook_for_stock` slot. A stand-in contributor keeps this file about
// the recipe page: where the slot is mounted and who holds it open.
function CookForStockProbe({
  data,
}: {
  data: SlotDataMap["recipe_cook_for_stock"];
}) {
  if (!data.open) return null;
  return (
    <div role="dialog" aria-modal="true">
      Cook {data.recipe.name}
    </div>
  );
}
moduleRegistry.register({
  name: "maker",
  routes: [],
  slots: [
    {
      slot: "recipe_cook_for_stock",
      component: slotComponent(CookForStockProbe),
    },
  ],
});

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: ["recipes", "maker"],
    isModuleEnabled: (name: string) => name === "maker",
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

vi.mock("@/hooks/queries/useLocations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/queries/useLocations")>()),
  useLocationOffer: () => ({
    total: 0,
    first: [],
    emptyReason: "nothing-to-offer",
    isError: false,
    error: null,
    refetch: () => {},
  }),
  useLocationsById: () => ({ byId: new Map() }),
  useOfferedLocations: () => ({ data: [], isLoading: false }),
}));

const mealPlanMocks = vi.hoisted(() => ({
  useMealPlans: vi.fn().mockReturnValue({ data: [] }),
  useAddMealPlanEntry: vi.fn().mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
  }),
}));

vi.mock("@/modules/recipes/hooks/useMealPlans", () => ({
  useMealPlans: mealPlanMocks.useMealPlans,
  useAddMealPlanEntry: mealPlanMocks.useAddMealPlanEntry,
}));

vi.mock("@/modules/recipes/hooks/useRecipes", () => ({
  useExportRecipe: () => ({
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
  }),
}));

const recipe: Recipe = {
  id: "r1",
  organization_id: "o1",
  created_by: "u1",
  name: "Test Recipe",
  description: null,
  instructions: null,
  servings: 2,
  prep_time_minutes: null,
  image_url: null,
  source_url: null,
  tags: null,
  is_favorite: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ingredients: [],
  allergens: [],
};

const renderActions = (overrides: Partial<Recipe> = {}) => {
  const resolved = { ...recipe, ...overrides };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <RecipeDetailActions
          recipe={resolved}
          justCompleted={false}
          hasInstructions={Boolean(resolved.instructions)}
          onToggleFavorite={vi.fn()}
          onDuplicate={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onStartPicking={vi.fn()}
          onStartCooking={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe("RecipeDetailActions", () => {
  it("renders the secondary actions and the picking CTA", () => {
    renderActions();
    expect(screen.getByTitle("Edit")).toBeInTheDocument();
    expect(screen.getByText("Take from stock")).toBeInTheDocument();
  });

  it("offers to resume a picking that is still open", () => {
    renderActions({ picking_open: true } as Partial<Recipe>);
    expect(screen.getByText("Resume picking")).toBeInTheDocument();
    expect(screen.queryByText("Take from stock")).not.toBeInTheDocument();
  });

  it("frames the stock/meal-plan pair at the height of its neighbours", () => {
    renderActions();
    const frame = screen.getByTitle(
      "Schedules this recipe in the meal calendar",
    ).parentElement!;

    // A border with vertical padding stood 46 px beside 40 px controls.
    expect(frame).toHaveClass("ring-1");
    expect(frame).not.toHaveClass("border");
    expect(frame).not.toHaveClass("py-0.5");
    // The frame is the pair's one outline; borders on both buttons inside
    // would read as a double frame.
    expect(within(frame).getAllByRole("button")[0]).toHaveClass("border-0");
    expect(within(frame).getAllByRole("button")[1]).toHaveClass("border-0");
  });

  it("keeps the ⋯ overflow available on every screen size", () => {
    renderActions();
    expect(
      screen.getByRole("button", { name: "More actions" }),
    ).not.toHaveClass("sm:hidden");
  });

  it("anchors the ⋯ menu to the trigger's left edge", () => {
    renderActions();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(
      document.querySelector('[aria-label="More actions"][data-align="start"]'),
    ).not.toBeNull();
  });

  it("adds the recipe to a meal plan from the header", () => {
    mealPlanMocks.useMealPlans.mockReturnValue({
      data: [
        {
          id: "p1",
          name: "Week 30",
          start_date: "2026-08-11",
          end_date: "2026-08-17",
          enabled_slots: ["LUNCH"],
          default_servings: 2,
          shopping_list_id: null,
          entry_count: 0,
        },
      ],
    });
    mealPlanMocks.useAddMealPlanEntry.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false,
    });
    renderActions();
    fireEvent.click(screen.getByTestId("add-to-meal-plan-button"));
    expect(screen.getByTestId("meal-plan-picker-plan")).toBeInTheDocument();
  });

  it.each(["cook-for-stock-button", "add-to-meal-plan-button"])(
    "keeps the sheet behind %s across a change of width",
    (opener) => {
      const resize = mockResizableViewport();
      renderActions();
      fireEvent.click(screen.getByTestId(opener));
      const sheet = screen.getByRole("dialog");

      resize(true);
      expect(screen.getByRole("dialog")).toBe(sheet);
      resize(false);
      expect(screen.getByRole("dialog")).toBe(sheet);
    },
  );

  it("renders 'Cook step by step' as the primary action when instructions exist", () => {
    const onStartCooking = vi.fn();
    render(
      <MemoryRouter>
        <RecipeDetailActions
          recipe={{ ...recipe, instructions: "Mix everything." }}
          justCompleted={false}
          hasInstructions
          onToggleFavorite={vi.fn()}
          onDuplicate={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onStartPicking={vi.fn()}
          onStartCooking={onStartCooking}
        />
      </MemoryRouter>,
    );
    const cookButton = screen.getByRole("button", {
      name: "Cook step by step",
    });
    fireEvent.click(cookButton);
    expect(onStartCooking).toHaveBeenCalled();
  });

  it("omits the cooking action when the recipe has no instructions", () => {
    renderActions({ instructions: null });
    expect(
      screen.queryByRole("button", { name: "Cook step by step" }),
    ).not.toBeInTheDocument();
  });

  it("moves delete, duplicate and print behind the ⋯ menu", () => {
    renderActions();
    expect(
      screen.queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Duplicate" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Print" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Duplicate" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print" })).toBeInTheDocument();
  });
});

describe("RecipeDetailActions on a phone", () => {
  const barLabels = () =>
    within(screen.getByRole("region", { name: "Actions" }))
      .getAllByRole("button")
      .map((button) => button.textContent);

  const openMenu = () => {
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    return screen.getByRole("dialog", { name: "More actions" });
  };

  it("puts cooking in the bar, with taking from stock beside it", () => {
    mockPhoneViewport();
    renderActions({ instructions: "Mix everything." });

    expect(barLabels()).toEqual(["Take from stock", "Cook step by step"]);
  });

  it("makes a picking that is still open the due step", () => {
    mockPhoneViewport();
    renderActions({
      instructions: "Mix everything.",
      picking_open: true,
    } as Partial<Recipe>);

    expect(barLabels()).toEqual(["Cook step by step", "Resume picking"]);
  });

  it("takes from stock when there is nothing to cook by", () => {
    mockPhoneViewport();
    renderActions();

    expect(barLabels()).toEqual(["Take from stock"]);
  });

  it("keeps every other action behind the three dots", () => {
    mockPhoneViewport();
    renderActions();
    const menu = openMenu();

    for (const name of [
      "Favorite",
      "Edit",
      "Cook a batch for stock",
      "Add to meal plan",
      "Duplicate",
      "Print",
      "Delete",
    ]) {
      expect(within(menu).getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it.each([
    ["Add to meal plan", /No meal plans|meal plan/i],
    ["Cook a batch for stock", /^Cook Test Recipe$/],
  ])("opens the sheet of %s once the menu has closed", async (label, shown) => {
    mockPhoneViewport();
    renderActions();
    fireEvent.click(within(openMenu()).getByRole("button", { name: label }));

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "More actions" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(shown);
  });
});
