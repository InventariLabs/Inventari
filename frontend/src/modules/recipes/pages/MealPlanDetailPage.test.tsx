import { useState, type ReactNode } from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import { toast } from "sonner";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import type { MealPlan } from "@/modules/recipes/types/mealplans";
import MealPlanDetailPage from "./MealPlanDetailPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const moduleState = vi.hoisted(() => ({ shoppingLists: true }));

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: ["recipes", "shopping_lists"],
    isModuleEnabled: (name: string) =>
      name === "shopping_lists" && moduleState.shoppingLists,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

const {
  updatePlanMock,
  pickingSessionMock,
  addMock,
  eatMock,
  nutritionDays,
  planState,
} = vi.hoisted(() => ({
  updatePlanMock: vi.fn(),
  pickingSessionMock: vi.fn(),
  addMock: vi.fn(),
  eatMock: vi.fn(),
  nutritionDays: { current: [] as MealPlan["daily_nutrition_summary"] },
  planState: {
    empty: false,
    missing: false,
    entries: null as MealPlan["entries"] | null,
  },
}));

vi.mock("@/modules/recipes/hooks/useMealPlans", () => ({
  useMealPlan: () =>
    planState.missing
      ? {
          data: undefined,
          isLoading: false,
          isError: true,
          error: Object.assign(new Error("Not found"), {
            isAxiosError: true,
            response: { status: 404, data: { detail: "Not found" } },
          }),
          refetch: vi.fn(),
        }
      : { data: planFixture(), isLoading: false },
  useAddMealPlanEntry: () => ({ mutateAsync: addMock, isPending: false }),
  useDeleteMealPlanEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useEatMealPlanEntry: () => ({ mutateAsync: eatMock, isPending: false }),
  useUpdateMealPlan: () => ({ mutateAsync: updatePlanMock, isPending: false }),
  useUpdateMealPlanEntry: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCopyPlanToWeek: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGenerateMealPlanShoppingList: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

vi.mock("@/modules/recipes/hooks/useMealPlanSuggestions", () => ({
  useMealPlanSuggestions: () => ({
    data: [],
    isLoading: false,
    isError: false,
  }),
}));

vi.mock("@/modules/recipes/hooks/useRecipes", () => ({
  useRecipes: () => ({ data: { items: [], total: 0 }, isError: false }),
  usePatchCookingHistory: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

// The picking checklist reaches the API through this hook; an open session
// is all the cook flow below needs to show its working screen.
vi.mock("@/modules/recipes/hooks/usePickingSession", () => ({
  usePickingSession: (...args: unknown[]) => {
    pickingSessionMock(...args);
    return {
      state: {
        phase: "active",
        session: {
          picking_session_id: "sess-1",
          recipe_name: "Pasta",
          servings: 2,
          items_to_pick: [],
        },
        items: [],
      },
      isLoading: false,
      error: null,
      refusals: {},
      startSession: vi.fn(),
      scan: vi.fn(),
      resolveDisambiguation: vi.fn(),
      undoPick: vi.fn(),
      dismissOpenedSuggestion: vi.fn(),
      completeSession: vi.fn(),
      cancelSession: vi.fn(),
      refreshSession: vi.fn(),
      reset: vi.fn(),
    };
  },
}));

function planFixture(): MealPlan {
  const plan = basePlan();
  if (planState.empty) plan.entries = [];
  if (planState.entries) plan.entries = planState.entries;
  return plan;
}

function basePlan(): MealPlan {
  return {
    id: "mp1",
    name: "Test Week",
    start_date: "2026-08-14",
    end_date: "2026-08-15",
    enabled_slots: ["BREAKFAST", "LUNCH", "DINNER"],
    default_servings: 2,
    shopping_list_id: null,
    meals_added_since_list: false,
    notes: null,
    entries: [
      {
        id: "e1",
        date: "2026-08-14",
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
      {
        id: "e2",
        date: "2026-08-14",
        slot: "DINNER",
        kind: "recipe",
        recipe_id: "r2",
        recipe_name: "Soup",
        product_name: "",
        recipe_image_url: null,
        servings: 2,
        notes: null,
        order: 1,
        is_completed: false,
        picking_session_id: null,
        picking_open: false,
      },
      {
        id: "e3",
        date: "2026-08-15",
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
      {
        id: "e4",
        date: "2026-08-14",
        slot: "LUNCH",
        kind: "recipe",
        recipe_id: "r2",
        recipe_name: "Soup",
        product_name: "",
        recipe_image_url: null,
        servings: 1,
        notes: null,
        order: 0,
        is_completed: false,
        picking_session_id: null,
        picking_open: false,
      },
    ],
    daily_nutrition_summary: nutritionDays.current,
    created_by: "u1",
    created_at: "2026-08-14T08:00:00Z",
    updated_at: "2026-08-14T08:00:00Z",
  };
}

/** Mimics ModuleShell: renders header data set via useModulePageHeader. */
function ShellWrapper({ children }: { children: ReactNode }) {
  const [headerData, setHeaderData] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider
      value={{ data: headerData, setHeader: setHeaderData }}
    >
      {headerData.title && <h1>{headerData.title}</h1>}
      <header data-testid="page-header">{headerData.actions}</header>
      {children}
    </PageHeaderContext.Provider>
  );
}

// Each test starts from the plan being there; the not-found case asks for it
// to be missing itself.
beforeEach(() => {
  planState.missing = false;
});

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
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
}

function slotConflictError(slot: string, count: number): Error {
  return Object.assign(new Error("Conflict"), {
    isAxiosError: true,
    response: {
      data: {
        detail: {
          code: "MEAL_PLAN_SLOT_CONFLICT",
          message: `Entries exist in disabled slots: ${slot}`,
          conflicts: [{ slot, count }],
        },
      },
    },
  });
}

describe("MealPlanDetailPage header", () => {
  beforeEach(() => {
    signInWith(["recipes:read", "recipes:write", "recipes:consume"]);
  });

  afterEach(() => signOut());

  it("keeps the plan's copy and settings actions together in the header", async () => {
    renderPage();

    const header = screen.getByTestId("page-header");
    await waitFor(() =>
      expect(
        within(header).getByRole("button", { name: "Copy to another week" }),
      ).toBeInTheDocument(),
    );
    // Copy and settings share the header: the plan's own actions belong in
    // one place.
    expect(
      within(header).getByRole("button", { name: "Plan settings" }),
    ).toBeInTheDocument();
  });

  it("leaves the header empty when the plan is not found", async () => {
    // A plan that is not there has no copy or settings to offer, and the
    // not-found answer beneath names what is missing on its own.
    planState.missing = true;
    renderPage();

    expect(await screen.findByText("Plan not found")).toBeInTheDocument();
    const header = screen.getByTestId("page-header");
    expect(header).toBeEmptyDOMElement();
    expect(
      screen.queryByRole("button", { name: "Plan settings" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Copy to another week" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });
});

describe("MealPlanDetailPage slot conflict dialog", () => {
  beforeEach(() => {
    updatePlanMock.mockReset();
    signInWith(["recipes:read", "recipes:write", "recipes:consume"]);
  });

  afterEach(() => signOut());

  it("opens the settings in a sheet on a phone", async () => {
    updatePlanMock.mockResolvedValueOnce(planFixture());
    mockPhoneViewport();
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Plan settings" }),
    );

    const sheet = await screen.findByRole("dialog", { name: "Plan settings" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Dinner" }));
    expect(updatePlanMock).toHaveBeenCalledOnce();
  });

  it("shows a dialog naming the conflicting slot and entry count, and re-sends the PATCH with the removal flag on confirm", async () => {
    updatePlanMock
      .mockRejectedValueOnce(slotConflictError("DINNER", 3))
      .mockResolvedValueOnce(planFixture());

    renderPage();

    // Open the settings panel (gear button in the page header).
    fireEvent.click(screen.getByRole("button", { name: "Plan settings" }));

    // Disable the active Dinner slot — the API answers 409.
    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText("Dinner")).toBeInTheDocument();
    expect(within(dialog).getByText("3 planned meals")).toBeInTheDocument();

    // Confirm — the retry PATCH must carry the removal flag.
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: /disable and remove entries/i,
      }),
    );

    // Success closes the dialog; waiting for that gives the post-mutation
    // state updates somewhere inside act to land instead of after the test.
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );

    expect(updatePlanMock).toHaveBeenCalledTimes(2);
    expect(updatePlanMock.mock.calls[1][0]).toMatchObject({
      id: "mp1",
      data: {
        enabled_slots: ["BREAKFAST", "LUNCH"],
        remove_conflicting_entries: true,
      },
    });
  });

  it("falls back to the generic update error for other failures", async () => {
    updatePlanMock.mockRejectedValueOnce(
      Object.assign(new Error("Boom"), {
        isAxiosError: true,
        response: {
          data: { detail: { code: "SOMETHING_ELSE", message: "x" } },
        },
      }),
    );

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Plan settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Could not update plan"),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  describe("a plan with no meals", () => {
    beforeEach(() => {
      planState.empty = true;
    });
    afterEach(() => {
      planState.empty = false;
    });

    it("says why the plan cannot be copied or turned into a list", () => {
      renderPage();

      const copy = screen.getByRole("button", { name: "Copy to another week" });
      expect(copy).toBeDisabled();
      const hint = screen.getByText(
        "Add at least one meal to generate a shopping list or copy this plan.",
      );
      expect(copy).toHaveAccessibleDescription(hint.textContent ?? "");
    });

    it("names only the copy when the organization has no shopping lists", () => {
      moduleState.shoppingLists = false;
      try {
        renderPage();

        expect(
          screen.getByText("Add at least one meal to copy this plan."),
        ).toBeInTheDocument();
        expect(screen.queryByText(/shopping list/)).not.toBeInTheDocument();
      } finally {
        moduleState.shoppingLists = true;
      }
    });
  });
});

describe("MealPlanDetailPage cook flow", () => {
  beforeEach(() => {
    pickingSessionMock.mockClear();
    signInWith(["recipes:read", "recipes:write", "recipes:consume"]);
    // A past day offers no cooking; stand on the plan's first day.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-14T08:00:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
    signOut();
  });

  it("starts the cook from the card it was pressed on, not a sibling planned for the same recipe", async () => {
    renderPage();
    // Pasta is planned on the 14th (e1) and on the 15th (e3): the second
    // Cook Now button is the card of the 15th.
    const cookButtons = screen.getAllByRole("button", { name: /^Cook Now/ });
    const pastaCards = cookButtons.filter(
      (button) =>
        within(button.parentElement!.parentElement!).queryByText("Pasta") !==
        null,
    );
    expect(pastaCards).toHaveLength(2);

    fireEvent.click(pastaCards[1]);

    await screen.findAllByRole("dialog");
    expect(pickingSessionMock).toHaveBeenCalledWith("r1", "e3");
    expect(pickingSessionMock).not.toHaveBeenCalledWith("r1", "e1");
  });

  // The picking screens bring their own sheets. Wrapped in a sheet of the
  // page's, the wrapper's backdrop stood above the checklist: every tap on
  // an ingredient or on Finish picking landed on it and closed the flow.
  it("opens the picking checklist as the only dialog on the page", async () => {
    renderPage();

    fireEvent.click(screen.getAllByRole("button", { name: /^Cook Now/ })[0]);

    const dialogs = await screen.findAllByRole("dialog");
    expect(dialogs).toHaveLength(1);
    expect(
      within(dialogs[0]).getAllByRole("button", { name: /finish picking/i })
        .length,
    ).toBeGreaterThan(0);
  });
});

function unfoldNutrition() {
  fireEvent.click(screen.getByRole("button", { name: /^Nutrition:/ }));
}

describe("MealPlanDetailPage daily nutrition", () => {
  beforeEach(() => {
    signInWith(["recipes:read"]);
  });

  afterEach(() => {
    nutritionDays.current = [];
    signOut();
  });

  it("flags a day at 90% coverage: a whole dish can hide in the other tenth", () => {
    nutritionDays.current = [
      {
        date: "2026-08-16",
        calories_kcal: 810,
        protein_g: null,
        fat_g: 90,
        carbs_g: null,
        coverage: 0.9,
        generic_values: false,
      },
    ];
    renderPage();
    unfoldNutrition();

    expect(
      screen.getByText("Nutrition data available for 90% of ingredients only"),
    ).toBeInTheDocument();
  });

  it("says how much of a day was measured, and prints a dash for a nutrient nobody measured", () => {
    nutritionDays.current = [
      {
        date: "2026-08-14",
        calories_kcal: 244,
        protein_g: null,
        fat_g: 27.6,
        carbs_g: null,
        coverage: 0.33,
        generic_values: false,
      },
      {
        date: "2026-08-15",
        calories_kcal: 500,
        protein_g: 20,
        fat_g: 10,
        carbs_g: 60,
        coverage: 1,
        generic_values: false,
      },
    ];
    renderPage();
    unfoldNutrition();

    const table = within(screen.getByRole("table"));
    const note = table.getByText(
      "Nutrition data available for 33% of ingredients only",
    );
    expect(table.getAllByText(/ingredients only/)).toHaveLength(1);
    // The note belongs to the partly measured day, not to the complete one.
    const first = within(screen.getByRole("table"))
      .getByText(/14 Aug/)
      .closest("tbody")!;
    expect(first).toContainElement(note);
    expect(within(first).getAllByText("–")).toHaveLength(2);
    expect(screen.queryByText("0 g")).not.toBeInTheDocument();
  });
});

describe("MealPlanDetailPage products and notes", () => {
  const entry = {
    date: "2026-08-14",
    slot: "LUNCH" as const,
    recipe_id: null,
    recipe_name: "",
    product_name: "",
    recipe_image_url: null,
    servings: 1,
    notes: null,
    order: 0,
    is_completed: false,
    picking_session_id: null,
    picking_open: false,
  };
  const yoghurt = {
    ...entry,
    id: "p1",
    kind: "product" as const,
    template_id: "t1",
    product_name: "Yoghurt",
    quantity: "2",
    uom_id: "pcs",
    uom_symbol: "pcs",
  };
  const note = {
    ...entry,
    id: "n1",
    kind: "note" as const,
    notes: "Eating out",
  };

  beforeEach(() => {
    signInWith(["recipes:read", "recipes:write", "recipes:consume"]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-14T08:00:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
    planState.entries = null;
    addMock.mockReset();
    eatMock.mockReset();
    signOut();
  });

  it("asks before a planned product leaves stock, then takes it", async () => {
    planState.entries = [yoghurt];
    eatMock.mockResolvedValue(yoghurt);
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Eaten: Yoghurt" }));
    const question = screen.getByRole("alertdialog");
    expect(question).toHaveTextContent(
      "2 pcs. of Yoghurt will be taken out of stock.",
    );
    expect(eatMock).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Eaten" }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(eatMock).toHaveBeenCalledWith({ planId: "mp1", entryId: "p1" });
    expect(toast.success).toHaveBeenCalledWith("Taken out of stock");
  });

  it("keeps the question open and says why the stock was not taken", async () => {
    planState.entries = [yoghurt];
    eatMock.mockRejectedValue(new Error("boom"));
    vi.mocked(toast.success).mockClear();
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Eaten: Yoghurt" }));
    const question = screen.getByRole("alertdialog");
    fireEvent.click(within(question).getByRole("button", { name: "Eaten" }));

    expect(await within(question).findByRole("alert")).toHaveTextContent(
      "Could not mark this as eaten",
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("adds a note to the day and meal the sheet was opened on", async () => {
    planState.entries = [];
    addMock.mockResolvedValue(note);
    renderPage();

    fireEvent.click(
      screen.getAllByRole("button", { name: /Add a meal: Lunch/ })[0],
    );
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Eating out" }));
    fireEvent.click(screen.getByRole("button", { name: "Add to plan" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(addMock).toHaveBeenCalledWith({
      planId: "mp1",
      data: { date: "2026-08-14", slot: "LUNCH", notes: "Eating out" },
    });
  });

  it("has nothing to shop for when the plan holds only notes", () => {
    planState.entries = [note];
    renderPage();

    expect(
      screen.getByRole("button", { name: "Generate Shopping List" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Copy to another week" }),
    ).toBeEnabled();
  });
});
