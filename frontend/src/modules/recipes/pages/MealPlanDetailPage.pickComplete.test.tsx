import { useState, type ReactNode } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { signInWith, signOut } from "@/test/auth";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { queryKeys } from "@/hooks/queries/keys";
import type { MealPlan } from "@/modules/recipes/types/mealplans";
import { server } from "@/test/mocks/server";
import MealPlanDetailPage from "./MealPlanDetailPage";

/**
 * A pick started from a meal plan finishes like one finished by hand: the
 * meal takes its mark and the person is asked how it was. The closing pick
 * must hand its session to the plan, or the plan stays silent and asks no
 * rating.
 */

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: ["recipes", "shopping_lists"],
    isModuleEnabled: (name: string) => name === "shopping_lists",
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

vi.mock("@/modules/recipes/hooks/useMealPlans", () => ({
  useMealPlan: () => ({ data: planFixture(), isLoading: false }),
  useAddMealPlanEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteMealPlanEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useEatMealPlanEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateMealPlan: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateMealPlanEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCopyPlanToWeek: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGenerateMealPlanShoppingList: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

vi.mock("@/modules/recipes/hooks/useRecipes", () => ({
  usePatchCookingHistory: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function planFixture(): MealPlan {
  return {
    id: "mp1",
    name: "Test Week",
    start_date: "2099-01-14",
    end_date: "2099-01-14",
    enabled_slots: ["DINNER"],
    default_servings: 2,
    shopping_list_id: null,
    meals_added_since_list: false,
    notes: null,
    entries: [
      {
        id: "e1",
        date: "2099-01-14",
        slot: "DINNER",
        kind: "recipe",
        recipe_id: "r1",
        recipe_name: "Pasta",
        product_name: "",
        recipe_image_url: null,
        servings: 2,
        notes: null,
        order: 0,
        is_completed: false,
        picking_session_id: null,
        picking_open: false,
      },
    ],
    daily_nutrition_summary: [],
    created_by: "u1",
    created_at: "2099-01-14T08:00:00Z",
    updated_at: "2099-01-14T08:00:00Z",
  };
}

const start = {
  picking_session_id: "sess-1",
  recipe_name: "Pasta",
  servings: 2,
  items_to_pick: [
    {
      ingredient_id: "ing-1",
      name: "Spaghetti",
      quantity_to_pick: 200,
      uom_symbol: "g",
      recommended_item_id: "item-1",
      location: "Pantry",
      fefo_days_left: null,
      fefo_expiry_date: null,
      status: "pending" as const,
      is_linked: true,
    },
  ],
};

const lastPick = {
  status: "picked",
  ingredient_id: "ing-1",
  ingredient_name: "Spaghetti",
  quantity_consumed: 200,
  uom_symbol: "g",
  session_complete: true,
  message: "picked",
};

/** Mimics ModuleShell: renders header data set via useModulePageHeader. */
function ShellWrapper({ children }: { children: ReactNode }) {
  const [headerData, setHeaderData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider
      value={{ data: headerData, setHeader: setHeaderData }}
    >
      {headerData.title && <h1>{headerData.title}</h1>}
      {headerData.actions}
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/recipes/meal-planner/mp1"]}>
        <Routes>
          <Route
            path="/recipes/meal-planner/:id"
            element={
              <ShellWrapper>
                <MealPlanDetailPage />
              </ShellWrapper>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

describe("MealPlanDetailPage — a pick that closes on its last ingredient", () => {
  beforeEach(() => {
    signInWith(["recipes:read", "recipes:write", "recipes:consume"]);
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json(start),
      ),
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json(lastPick),
      ),
      http.post("/api/v1/recipes/:id/picking/:sessionId/complete", () =>
        HttpResponse.json({ status: "completed", session_id: "sess-1" }),
      ),
    );
  });

  afterEach(() => signOut());

  it("marks the meal and asks for a rating", async () => {
    const { queryClient } = renderPage();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: /cook now.*pasta/i }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: /take from stock|pobierz ze stanu/i,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Spaghetti/ }));
    // What was taken comes first, the rating after it.
    expect(
      await screen.findByRole("dialog", { name: "Taken from stock" }),
    ).toHaveTextContent("Spaghetti200 g");
    expect(
      screen.queryByRole("dialog", { name: /how was it|jak było/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Close"));

    expect(
      await screen.findByRole("dialog", { name: /how was it|jak było/i }),
    ).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.mealPlans.detail("mp1"),
    });
  });
});
