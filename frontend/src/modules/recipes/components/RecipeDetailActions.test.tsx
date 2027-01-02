import { useState, type ComponentProps } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  act,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { signInWith, signOut } from "@/test/auth";
import i18n from "@/test/mocks/i18n";
import { mockPhoneViewport, mockResizableViewport } from "@/test/viewport";
import {
  RecipeCookButtons,
  RecipeDetailActions,
  type RecipeSheet,
} from "./RecipeDetailActions";
import type { Recipe } from "../types/core";
import { PHONE_QUERY, useMediaQuery } from "@/module-sdk";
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
    isModuleEnabled: (name: string) =>
      name === "maker" || name === "shopping_lists",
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

const shopping = vi.hoisted(() => ({
  statuses: [] as string[],
  add: vi.fn(),
}));

vi.mock("@/modules/recipes/hooks/useRecipes", () => ({
  useExportRecipe: () => ({
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
  }),
  useRecipeAvailability: () => ({
    data: {
      ingredients: shopping.statuses.map((status) => ({
        status,
        excluded: false,
      })),
    },
  }),
  useOpenShoppingLists: () => ({ data: [], isError: false, isLoading: false }),
  useAddToShoppingList: () => ({
    mutateAsync: shopping.add.mockResolvedValue({ added: 1 }),
    isPending: false,
  }),
}));

/** Someone who writes recipes and also plans production. */
const COOK = ["recipes:read", "recipes:write", "maker:write", "maker:manage"];

beforeEach(() => {
  // The shopping list is written through `recipes:write`.
  signInWith(COOK);
  shopping.statuses = [];
  shopping.add.mockClear();
});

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

afterEach(() => signOut());

type Overrides = Partial<Recipe> & { picking_open?: boolean };

/** The header's actions and the buttons beside the recipe, as the page puts
 * them together: it holds the open sheet and draws the buttons from `md` up. */
function Harness({
  recipe: shown,
  onStartCooking,
}: {
  recipe: Recipe;
  onStartCooking: () => void;
}) {
  const [sheet, setSheet] = useState<RecipeSheet | null>(null);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const cooking: ComponentProps<typeof RecipeCookButtons> = {
    recipe: shown,
    activeServings: 2,
    justCompleted: false,
    hasInstructions: Boolean(shown.instructions),
    onStartPicking: vi.fn(),
    onStartCooking,
    onPlan: () => setSheet("plan"),
  };
  return (
    <>
      <RecipeDetailActions
        {...cooking}
        sheet={sheet}
        onSheetChange={setSheet}
        onToggleFavorite={vi.fn()}
        onDuplicate={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
      {!isPhone && <RecipeCookButtons {...cooking} />}
    </>
  );
}

const renderActions = (
  overrides: Overrides = {},
  onStartCooking: () => void = vi.fn(),
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Harness
          recipe={{ ...recipe, ...overrides }}
          onStartCooking={onStartCooking}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
};

describe("RecipeDetailActions", () => {
  it("renders the secondary actions and the picking CTA", () => {
    renderActions();
    expect(screen.getByTitle("Edit")).toBeInTheDocument();
    expect(screen.getByText("Take from stock")).toBeInTheDocument();
  });

  it("offers to resume a picking that is still open", () => {
    renderActions({ picking_open: true });
    expect(screen.getByText("Resume picking")).toBeInTheDocument();
    expect(screen.queryByText("Take from stock")).not.toBeInTheDocument();
  });

  it("offers cooking a batch for stock behind the ⋯ menu", () => {
    renderActions();
    expect(
      screen.queryByRole("button", { name: "Cook a batch for stock" }),
    ).not.toBeInTheDocument();

    openMenu();
    fireEvent.click(screen.getByTestId("cook-for-stock-button"));

    expect(screen.getByRole("dialog")).toHaveTextContent("Cook Test Recipe");
  });

  it.each(["maker:write", "maker:manage"])(
    "does not offer cooking a batch without %s",
    (missing) => {
      signInWith(COOK.filter((key) => key !== missing));
      renderActions();
      openMenu();

      expect(
        screen.getByRole("button", { name: "Duplicate" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("cook-for-stock-button"),
      ).not.toBeInTheDocument();
    },
  );

  it("puts what the recipe lacks on a shopping list from its button", async () => {
    shopping.statuses = ["missing", "available", "unknown"];
    renderActions();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Add missing (2)",
      }),
    );

    await waitFor(() =>
      expect(shopping.add).toHaveBeenCalledWith({ servings: 2 }),
    );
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

  it("adds the recipe to a meal plan from its button", () => {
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

  it.each([
    ["cook-for-stock-button", openMenu],
    ["add-to-meal-plan-button", () => {}],
  ])("keeps the sheet behind %s across a change of width", (opener, reveal) => {
    const resize = mockResizableViewport();
    renderActions();
    reveal();
    fireEvent.click(screen.getByTestId(opener));
    const sheet = screen.getByRole("dialog");

    resize(true);
    expect(screen.getByRole("dialog")).toBe(sheet);
    resize(false);
    expect(screen.getByRole("dialog")).toBe(sheet);
  });

  it("renders 'Cook step by step' as the primary action when instructions exist", () => {
    const onStartCooking = vi.fn();
    renderActions({ instructions: "Mix everything." }, onStartCooking);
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
    within(screen.getByRole("region"))
      .getAllByRole("button")
      .map((button) => button.textContent);

  const menu = () => {
    openMenu();
    return screen.getByRole("dialog", { name: "More actions" });
  };

  it("puts cooking in the bar, with taking from stock beside it", () => {
    mockPhoneViewport();
    renderActions({ instructions: "Mix everything." });

    expect(barLabels()).toEqual(["Take from stock", "Cook"]);
  });

  it("makes a picking that is still open the due step", () => {
    mockPhoneViewport();
    renderActions({
      instructions: "Mix everything.",
      picking_open: true,
    });

    expect(barLabels()).toEqual(["Cook", "Resume picking"]);
  });

  it("takes from stock when there is nothing to cook by", () => {
    mockPhoneViewport();
    renderActions();

    expect(barLabels()).toEqual(["Take from stock"]);
  });

  it("offers the shopping list beside cooking while something is missing", async () => {
    mockPhoneViewport();
    shopping.statuses = ["missing"];
    renderActions({ instructions: "Mix everything." });

    expect(barLabels()).toEqual(["To shopping list", "Cook"]);
    fireEvent.click(screen.getByRole("button", { name: "To shopping list" }));
    await waitFor(() => expect(shopping.add).toHaveBeenCalled());
    expect(
      within(menu()).getByRole("button", { name: "Take from stock" }),
    ).toBeInTheDocument();
  });

  it("names the bar's steps in words short enough for one line", async () => {
    mockPhoneViewport();
    await act(() => i18n.changeLanguage("de"));
    try {
      renderActions({ instructions: "Mix everything." });

      expect(barLabels()).toEqual(["Entnehmen", "Kochen"]);
      cleanup();
      renderActions({ instructions: "Mix everything.", picking_open: true });
      expect(barLabels()).toEqual(["Kochen", "Rest entnehmen"]);
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("keeps every other action behind the three dots", () => {
    mockPhoneViewport();
    renderActions();
    const shown = menu();

    for (const name of [
      "Favorite",
      "Edit",
      "Cook a batch for stock",
      "Add to meal plan",
      "Duplicate",
      "Print",
      "Delete",
    ]) {
      expect(within(shown).getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("does not offer cooking a batch to someone who may not plan one", () => {
    mockPhoneViewport();
    signInWith(["recipes:read", "recipes:write", "maker:write"]);
    renderActions();
    const shown = menu();

    expect(
      within(shown).getByRole("button", { name: "Add to meal plan" }),
    ).toBeInTheDocument();
    expect(
      within(shown).queryByRole("button", { name: "Cook a batch for stock" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["Add to meal plan", /No meal plans|meal plan/i],
    ["Cook a batch for stock", /^Cook Test Recipe$/],
  ])("opens the sheet of %s once the menu has closed", async (label, shown) => {
    mockPhoneViewport();
    renderActions();
    fireEvent.click(within(menu()).getByRole("button", { name: label }));

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "More actions" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(shown);
  });
});
