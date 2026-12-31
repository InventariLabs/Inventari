import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import type { ComponentProps } from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";
import RecipeAvailabilityChecker from "./RecipeAvailabilityChecker";
import { AddMissingToList } from "./AddMissingToList";
import { toast } from "sonner";
import type { IngredientAvailability } from "@/modules/recipes/types/core";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("../hooks/useMealPlans", () => ({
  useShoppingExclusions: () => ({ data: [], isLoading: false }),
  useCreateShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
}));

// The ingredient row asks the UoM catalogue whether the shelf's unit is
// counted, and this tree renders without the app's query client.
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>();
  return { ...actual, useUoms: () => ({ data: [] }) };
});

const availabilityData: {
  recipe_id: string;
  servings: number;
  ingredients: IngredientAvailability[];
} = {
  recipe_id: "r1",
  servings: 4,
  ingredients: [
    {
      ingredient_id: "i1",
      name: "Tomatoes",
      required_quantity: 2,
      required_uom: "kg",
      status: "missing",
      match_type: null,
      is_linked: false,
      is_spice: false,
      quantities_comparable: true,
      available_quantity: null,
      available_uom: null,
      best_item: null,
      alternative_items: [],
      display_text: null,
      original_quantity: null,
      original_unit_text: null,
      excluded: false,
    } satisfies IngredientAvailability,
  ],
};

const mockAddToShoppingList = vi.fn();
const mockUseOpenShoppingLists = vi.fn();

vi.mock("../hooks/useRecipes", () => ({
  useRecipeAvailability: () => ({
    isLoading: false,
    isFetching: false,
    data: availabilityData,
    refetch: vi.fn(),
  }),
  useAddToShoppingList: () => ({
    mutateAsync: mockAddToShoppingList,
    isPending: false,
  }),
  useLinkIngredientTemplate: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useOpenShoppingLists: () => mockUseOpenShoppingLists(),
  useSubstituteActions: () => ({
    name: { mutateAsync: vi.fn(), isPending: false },
    choose: { mutateAsync: vi.fn(), isPending: false },
    drop: { mutateAsync: vi.fn(), isPending: false },
  }),
}));

const modulesMock = vi.hoisted(() => ({ shoppingListsEnabled: true }));

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: modulesMock.shoppingListsEnabled ? ["shopping_lists"] : [],
    isModuleEnabled: (name: string) =>
      name === "shopping_lists" && modulesMock.shoppingListsEnabled,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

/** The ingredients and the list button, as the page puts them together. */
function CheckerWithListButton(
  props: ComponentProps<typeof RecipeAvailabilityChecker>,
) {
  return (
    <>
      <RecipeAvailabilityChecker {...props} />
      <AddMissingToList
        recipeId={props.recipeId}
        activeServings={props.activeServings}
      />
    </>
  );
}

describe("RecipeAvailabilityChecker — shopping list toast", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Adding to a shopping list writes through `recipes:write`.
    signInWith(["recipes:read", "recipes:write"]);
    modulesMock.shoppingListsEnabled = true;
    mockUseOpenShoppingLists.mockReturnValue({ data: [] });
    // The picked list is remembered across cards; each test starts unpicked.
    window.localStorage.clear();
    availabilityData.ingredients = [
      {
        ingredient_id: "i1",
        name: "Tomatoes",
        required_quantity: 2,
        required_uom: "kg",
        status: "missing",
        match_type: null,
        is_linked: false,
        is_spice: false,
        quantities_comparable: true,
        available_quantity: null,
        available_uom: null,
        best_item: null,
        alternative_items: [],
        display_text: null,
        original_quantity: null,
        original_unit_text: null,
        excluded: false,
      } satisfies IngredientAvailability,
    ];
  });

  it("exposes aria-expanded on the spices toggle", () => {
    availabilityData.ingredients = [
      ...availabilityData.ingredients,
      {
        ingredient_id: "i2",
        name: "Salt",
        required_quantity: 5,
        required_uom: "g",
        status: "available",
        match_type: null,
        is_linked: false,
        is_spice: false,
        quantities_comparable: true,
        available_quantity: null,
        available_uom: null,
        best_item: null,
        alternative_items: [],
        display_text: null,
        original_quantity: null,
        original_unit_text: null,
        excluded: false,
      } satisfies IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    const toggle = screen.getByRole("button", { name: /seasonings/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps a one-piece ingredient among the main ingredients", () => {
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        ingredient_id: "i-egg",
        name: "Egg",
        required_quantity: 1,
        required_uom: "pcs",
      },
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    // One egg is not seasoning: the card folds only the amounts that read as
    // seasoning into the collapsed spices section, never a countable ingredient.
    expect(screen.getByText("Egg")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /seasonings/i }),
    ).not.toBeInTheDocument();
  });

  it("folds a marked piece into the seasonings section", () => {
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        ingredient_id: "i-bay",
        name: "Bay leaf",
        required_quantity: 1,
        required_uom: "pcs",
        status: "available",
        // One bay leaf is not a spice by amount — the cook marked it one in
        // the import review, and that mark travels on the ingredient.
        is_spice: true,
      },
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    // Not in the main list…
    expect(screen.queryByText("Bay leaf")).not.toBeInTheDocument();
    // …it is under the seasonings, which the amount alone would not do.
    fireEvent.click(screen.getByRole("button", { name: /seasonings/i }));
    expect(screen.getByText("Bay leaf")).toBeInTheDocument();
  });

  it("keeps a seasoning that is missing out of the folded section", () => {
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        ingredient_id: "i-salt",
        name: "Salt",
        required_quantity: 5,
        required_uom: "g",
        status: "missing",
      },
      {
        ...availabilityData.ingredients[0],
        ingredient_id: "i-pepper",
        name: "Pepper",
        required_quantity: 2,
        required_uom: "g",
        status: "available",
      },
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    // The one the footer counts as missing is named without a click…
    expect(screen.getByText("Salt")).toBeInTheDocument();
    // …the one on the shelf stays behind the fold.
    expect(screen.queryByText("Pepper")).not.toBeInTheDocument();
  });

  it("counts what is at home and what needs a look on one line", () => {
    availabilityData.ingredients = [
      ...availabilityData.ingredients,
      {
        ingredient_id: "i3",
        name: "Cardamom",
        required_quantity: 2,
        required_uom: "g",
        status: "unknown",
        match_type: null,
        is_linked: false,
        is_spice: false,
        quantities_comparable: true,
        available_quantity: null,
        available_uom: null,
        best_item: null,
        alternative_items: [],
        display_text: null,
        original_quantity: null,
        original_unit_text: null,
        excluded: false,
      } satisfies IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("have-of")).toHaveTextContent(
      /^You have 0 of 2 · 1 to check$/,
    );
  });

  it("disables Add missing when nothing is missing", () => {
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        status: "available",
      } as IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: /add missing/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title");
  });

  it("disables Add missing when every missing ingredient is Always at home", () => {
    // Measured live: Fresh Basil on the exclusions list was the only
    // ingredient off the shelf — the legend said "Missing 1", the button
    // was live, and the click added 0 lines. The door reads the same
    // verdict the list rule applies.
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        name: "Fresh Basil",
        status: "missing",
        excluded: true,
      } as IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: /add missing/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title");
  });

  it("keeps Add missing live while a missing ingredient is not Always at home", () => {
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        name: "Fresh Basil",
        status: "missing",
        excluded: true,
      } as IngredientAvailability,
      {
        ingredient_id: "i2",
        name: "Parmesan",
        required_quantity: 100,
        required_uom: "g",
        status: "missing",
        match_type: null,
        is_linked: false,
        quantities_comparable: true,
        available_quantity: null,
        available_uom: null,
        best_item: null,
        alternative_items: [],
        display_text: null,
        original_quantity: null,
        original_unit_text: null,
        is_spice: false,
        excluded: false,
      } satisfies IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /add missing/i })).toBeEnabled();
  });

  it("keeps Add missing live when an ingredient is insufficient", () => {
    // The button and the backend's line share one predicate: a short
    // ingredient leaves something to buy.
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        status: "insufficient",
      } as IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /add missing/i })).toBeEnabled();
  });

  it("closes Add missing when the only stock found by name covers the recipe", () => {
    // "Similar" stock covers the ingredient, as the meal plan counts it:
    // the backend adds no line for it, so the door must not open over a
    // click that would add none.
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        status: "available_approx",
      } as IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("have-of")).toHaveTextContent("You have 1 of 1");
    expect(screen.getByRole("button", { name: /add missing/i })).toBeDisabled();
  });

  it("closes Add missing when the only line left cannot be compared", () => {
    // 200 g asked, 2 pieces held, nothing says what a piece weighs: not known
    // to be short, so the list does not send the reader to buy it.
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        name: "Onion",
        status: "incomparable",
        quantities_comparable: false,
        available_quantity: 2,
        available_uom: "pcs",
      } as IngredientAvailability,
    ];
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("have-of")).toHaveTextContent(
      "You have 0 of 1 · 1 to check",
    );
    expect(screen.getByRole("button", { name: /add missing/i })).toBeDisabled();
  });

  it("renders toast with list name when backend provides it", async () => {
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "sl1",
      added_count: 3,
      list_name: "Week 30",
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    const message = (toast.success as Mock).mock.calls[0][0];
    expect(message).toContain("3");
    expect(message).toContain("Week 30");
    expect(message).not.toContain("{{");
  });

  // Pressed a second time, the button answered "Added 0 items to list …",
  // which reads as "nothing was missing" or as a failure. Everything it
  // would add is already on that list, and the toast says so.
  it("says the missing goods are already on the list instead of adding 0", async () => {
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "sl1",
      added_count: 0,
      already_listed_count: 2,
      list_name: "Shopping list",
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.info).toHaveBeenCalled());
    const message = (toast.info as Mock).mock.calls[0][0];
    expect(message).toMatch(/already/i);
    expect(message).toContain("Shopping list");
    expect(message).not.toMatch(/Added 0/);
    expect(toast.success).not.toHaveBeenCalled();
  });

  // A line already on the list that the recipe needed more of is topped up:
  // the list changed, so the toast is not the "already listed" one.
  it("reports a topped-up line as written, not as already listed", async () => {
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "sl1",
      added_count: 0,
      changed_count: 1,
      already_listed_count: 0,
      list_name: "Shopping list",
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    const message = (toast.success as Mock).mock.calls[0][0];
    expect(message).toMatch(/Changed 1 product/i);
    expect(message).toContain("Shopping list");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("names added and changed rows apart instead of summing them", async () => {
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "sl1",
      added_count: 2,
      changed_count: 3,
      already_listed_count: 0,
      list_name: "Shopping list",
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    const message = (toast.success as Mock).mock.calls[0][0];
    expect(message).toMatch(/Added 2 products/i);
    expect(message).toMatch(/changed 3 products/i);
    expect(message).not.toMatch(/Added 5/);
  });

  it("says lowered and removed rows instead of saying the list already has them", async () => {
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "sl1",
      added_count: 0,
      changed_count: 3,
      removed_count: 2,
      already_listed_count: 0,
      list_name: "Shopping list",
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    const message = (toast.success as Mock).mock.calls[0][0];
    expect(message).toMatch(/Changed 3 products/i);
    expect(message).toMatch(/removed 2 products/i);
    expect(message).toContain("Shopping list");
    expect(toast.info).not.toHaveBeenCalled();
  });

  // The same goods on two open lists is two trips for one purchase; the
  // list is still written, and a second toast names where else they stand.
  it("names the other open list that already asks for the same goods", async () => {
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "sl2",
      added_count: 2,
      list_name: "Shopping list",
      on_other_lists: [
        { name: "Flour", list_id: "sl1", list_name: "Week 30" },
        { name: "Eggs", list_id: "sl1", list_name: "Week 30" },
      ],
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.warning).toHaveBeenCalled());
    const message = (toast.warning as Mock).mock.calls[0][0];
    expect(message).toContain("Flour, Eggs");
    expect(message).toContain("Week 30");
    expect(message).not.toContain("{{");
  });

  it("renders toast without raw placeholder when list_name is absent", async () => {
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "sl1",
      added_count: 1,
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    const message = (toast.success as Mock).mock.calls[0][0];
    expect(message).toContain("1");
    expect(message).not.toContain("{{");
    expect(message).not.toContain("Week 30");
  });

  it("reuses the active shopping list instead of creating a new one", async () => {
    mockUseOpenShoppingLists.mockReturnValue({
      data: [{ id: "active-1", name: "Week 30" }],
    });
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "active-1",
      added_count: 1,
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(mockAddToShoppingList).toHaveBeenCalledWith({
      servings: 4,
      shopping_list_id: "active-1",
    });
  });

  it("names the target list and sends the one picked when several are open", async () => {
    mockUseOpenShoppingLists.mockReturnValue({
      data: [
        { id: "newest", name: "Saturday market" },
        { id: "older", name: "Bakery run" },
      ],
    });
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "older",
      added_count: 1,
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    const picker = screen.getByRole("combobox", { name: /add to list/i });
    // The default is visible: the newest list stands selected.
    expect(picker).toHaveValue("newest");
    fireEvent.change(picker, { target: { value: "older" } });
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(mockAddToShoppingList).toHaveBeenCalledWith({
      servings: 4,
      shopping_list_id: "older",
    });
  });

  it("opens the next recipe on the list the reader picked last", async () => {
    mockUseOpenShoppingLists.mockReturnValue({
      data: [
        { id: "newest", name: "Saturday market" },
        { id: "older", name: "Bakery run" },
      ],
    });
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "older",
      added_count: 1,
    });
    const card = () => (
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />
    );
    const { unmount } = render(card());
    fireEvent.change(screen.getByRole("combobox", { name: /add to list/i }), {
      target: { value: "older" },
    });
    unmount();

    render(card());
    expect(screen.getByRole("combobox", { name: /add to list/i })).toHaveValue(
      "older",
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(mockAddToShoppingList).toHaveBeenCalledWith({
      servings: 4,
      shopping_list_id: "older",
    });
  });

  it("falls back to the newest list once the remembered one is closed", () => {
    mockUseOpenShoppingLists.mockReturnValue({
      data: [
        { id: "newest", name: "Saturday market" },
        { id: "older", name: "Bakery run" },
      ],
    });
    const card = () => (
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />
    );
    const { unmount } = render(card());
    fireEvent.change(screen.getByRole("combobox", { name: /add to list/i }), {
      target: { value: "older" },
    });
    unmount();
    mockUseOpenShoppingLists.mockReturnValue({
      data: [
        { id: "newest", name: "Saturday market" },
        { id: "third", name: "Pharmacy" },
      ],
    });

    render(card());
    expect(screen.getByRole("combobox", { name: /add to list/i })).toHaveValue(
      "newest",
    );
  });

  it("keeps Add missing disabled until the open lists have loaded", () => {
    mockUseOpenShoppingLists.mockReturnValue({
      data: undefined,
      isLoading: true,
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: /add missing/i });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mockAddToShoppingList).not.toHaveBeenCalled();
  });

  it("says the lists could not be loaded instead of passing for none", () => {
    mockUseOpenShoppingLists.mockReturnValue({
      data: undefined,
      isError: true,
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/could not be loaded/i);
  });

  it("offers no picker while there is only one open list", () => {
    mockUseOpenShoppingLists.mockReturnValue({
      data: [{ id: "only", name: "Week 30" }],
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(screen.queryByRole("combobox", { name: /add to list/i })).toBeNull();
  });

  it("leaves shopping_list_id empty when no active list exists", async () => {
    mockUseOpenShoppingLists.mockReturnValue({ data: [] });
    mockAddToShoppingList.mockResolvedValue({
      shopping_list_id: "new-1",
      added_count: 1,
    });
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /add missing/i }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    // Backend creates the first list when no id is sent.
    expect(mockAddToShoppingList).toHaveBeenCalledWith({ servings: 4 });
  });

  it("hides the shopping-list action when the shopping_lists module is disabled", () => {
    modulesMock.shoppingListsEnabled = false;
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /add missing/i }),
    ).not.toBeInTheDocument();
  });

  it("hides the shopping-list action from a reader", () => {
    // The button writes through `recipes:write`, so it is offered only to a
    // reader who holds it, on an installation that has the module.
    signOut();
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /add missing/i }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["a computer", false],
    ["a phone", true],
  ])("opens an ingredient's details from its line on %s", async (_, phone) => {
    if (phone) mockPhoneViewport();
    render(
      <RecipeAvailabilityChecker
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );
    const line = screen.getByTestId("ingredient-line");
    expect(line).toHaveTextContent(/^2 kg\s?Tomatoes$/);
    expect(screen.getByTestId("have-of")).toHaveTextContent(
      /^You have 0 of 1$/,
    );

    await userEvent.click(within(line).getByRole("button"));

    const details = screen.getByRole("dialog", { name: "Tomatoes · 2 kg" });
    expect(
      within(details).getByRole("button", { name: /link to product/i }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(details).getByRole("button", { name: /close/i }),
    );
    expect(screen.queryByTestId("ingredient-details")).not.toBeInTheDocument();
  });

  it("counts the lacking lines something at home can stand in for", () => {
    const [tomatoes] = availabilityData.ingredients;
    availabilityData.ingredients = [
      {
        ...tomatoes,
        substitutes: [{ template_id: "t1", name: "Passata", at_home: true }],
      },
      {
        ...tomatoes,
        ingredient_id: "i2",
        name: "Mirin",
        substitutes: [{ template_id: "t2", name: "Sake", at_home: false }],
      },
    ];
    render(
      <RecipeAvailabilityChecker
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("have-of")).toHaveTextContent(
      /^You have 0 of 2 · 1 has a substitute$/,
    );
  });

  it("keeps a seasoning cooked with a substitute out of the fold", () => {
    availabilityData.ingredients = [
      {
        ...availabilityData.ingredients[0],
        name: "Fresh basil",
        status: "available",
        is_spice: true,
        substitute: { template_id: "t1", name: "Dried basil" },
      },
    ];
    render(
      <RecipeAvailabilityChecker
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("ingredient-line")).toHaveTextContent(
      "instead of: Fresh basil",
    );
  });

  it("opens beside the line where the steps have a column of their own", async () => {
    mockWideViewport("(min-width: 1280px)");
    render(
      <RecipeAvailabilityChecker
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
        instructions="Chop the tomatoes."
      />,
    );
    const press = within(screen.getByTestId("ingredient-line")).getByRole(
      "button",
    );

    await userEvent.click(press);

    const panel = screen.getByRole("dialog", { name: "Tomatoes · 2 kg" });
    // No sheet: the page stays in use behind it, the line still marked.
    expect(panel).not.toHaveAttribute("aria-modal");
    expect(press).toHaveAttribute("aria-expanded", "true");

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("ingredient-details")).not.toBeInTheDocument();
    await waitFor(() => expect(press).toHaveFocus());

    await userEvent.click(press);
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: /close/i,
      }),
    );
    expect(screen.queryByTestId("ingredient-details")).not.toBeInTheDocument();

    await userEvent.click(press);
    await userEvent.click(screen.getByText("Chop the tomatoes."));
    expect(screen.queryByTestId("ingredient-details")).not.toBeInTheDocument();

    await userEvent.click(press);
    await userEvent.click(press);
    expect(screen.queryByTestId("ingredient-details")).not.toBeInTheDocument();
  });

  it("opens the usual sheet where there are no steps to stand beside", async () => {
    mockWideViewport("(min-width: 1280px)");
    render(
      <RecipeAvailabilityChecker
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );

    await userEvent.click(
      within(screen.getByTestId("ingredient-line")).getByRole("button"),
    );

    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
  });
});

afterEach(signOut);

describe("RecipeAvailabilityChecker — ingredient groups", () => {
  const line = (
    id: string,
    name: string,
    section: string | null,
    isSpice = false,
  ): IngredientAvailability => ({
    ingredient_id: id,
    name,
    section_name: section,
    required_quantity: 100,
    required_uom: "g",
    status: "available",
    match_type: null,
    is_linked: false,
    is_spice: isSpice,
    quantities_comparable: true,
    available_quantity: null,
    available_uom: null,
    best_item: null,
    alternative_items: [],
    display_text: null,
    original_quantity: null,
    original_unit_text: null,
    excluded: false,
  });

  beforeEach(() => {
    modulesMock.shoppingListsEnabled = true;
    mockUseOpenShoppingLists.mockReturnValue({ data: [] });
    availabilityData.ingredients = [
      line("i1", "Water", null),
      line("i2", "Flour", "Dough"),
      line("i3", "Nutmeg", "Filling", true),
      line("i4", "Bay leaf", null, true),
    ];
  });

  it.each([
    ["a computer", false],
    ["a phone", true],
  ])("shows the groups under their headings on %s", (_where, phone) => {
    if (phone) mockPhoneViewport();
    render(
      <CheckerWithListButton
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
      />,
    );

    expect(
      screen
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Dough", "Filling"]);
    // The phone draws the list in a frame, whose seasonings fold has its own
    // id.
    expect(screen.queryByTestId("recipe-spices") !== null).toBe(phone);
    // A grouped seasoning stays under its heading; an ungrouped one folds.
    expect(screen.getByText("Nutmeg")).toBeVisible();
    // The fold holds one line, the ungrouped seasoning.
    expect(screen.getByText(/\(1\)$/)).toBeInTheDocument();
  });

  it.each([
    ["a computer", false],
    ["a phone", true],
  ])("puts each group beside its own steps on %s", (_where, phone) => {
    if (phone) mockPhoneViewport();
    render(
      <RecipeAvailabilityChecker
        recipeId="r1"
        activeServings={4}
        onServingsChange={vi.fn()}
        instructions={
          "Heat the oven.\n\n## filling\n1. Grate.\n\n## Dough\n2. Knead."
        }
      />,
    );

    const rows = screen.getAllByTestId("cookbook-row");
    expect(rows).toHaveLength(3);
    // The introduction stands beside the lines no heading names.
    expect(rows[0]).toHaveTextContent("Water");
    expect(rows[0]).toHaveTextContent("Heat the oven.");
    expect(rows[1]).toHaveTextContent("Nutmeg");
    expect(rows[1]).toHaveTextContent("Grate.");
    expect(rows[1]).not.toHaveTextContent("Flour");
    expect(rows[2]).toHaveTextContent("Flour");
    expect(rows[2]).toHaveTextContent("Knead.");
    // The heading that placed the steps is not repeated over them.
    expect(
      screen.queryByRole("heading", { name: "filling" }),
    ).not.toBeInTheDocument();
    // Numbering carries on from the group before.
    expect(within(rows[2]).getByRole("list")).toHaveStyle({
      counterReset: "step 1",
    });
  });
});
