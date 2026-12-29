import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { signInWith, signOut } from "@/test/auth";
import { QueryWrapper } from "@/test/queryWrapper";
import { MealSlotSheet } from "./MealSlotSheet";

const mocks = vi.hoisted(() => ({
  useMealPlanSuggestions: vi.fn(),
  useRecipes: vi.fn(),
  searchProducts: vi.fn(),
  getItems: vi.fn(),
  isModuleEnabled: vi.fn(),
  useFlatUoms: vi.fn(),
}));

vi.mock("@/lib/api/productTemplates", () => ({
  productTemplatesApi: { search: mocks.searchProducts },
}));
vi.mock("@/lib/api/items", () => ({ itemsApi: { getAll: mocks.getItems } }));
vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({ isModuleEnabled: mocks.isModuleEnabled }),
}));
vi.mock("@/hooks/queries/useLocations", () => ({
  useLocationsById: () => ({
    byId: new Map([["fridge", { id: "fridge", name: "Fridge" }]]),
  }),
}));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useFlatUoms: mocks.useFlatUoms,
}));

vi.mock("@/modules/recipes/hooks/useMealPlanSuggestions", () => ({
  useMealPlanSuggestions: mocks.useMealPlanSuggestions,
}));

vi.mock("@/modules/recipes/hooks/useRecipes", () => ({
  useRecipes: mocks.useRecipes,
}));

function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname}
      {location.search}
    </div>
  );
}

function renderModal(onClose = vi.fn(), canWrite = true, onAdd = vi.fn()) {
  return render(
    <MemoryRouter initialEntries={["/recipes/meal-planner/mp1"]}>
      <Routes>
        <Route
          path="/recipes/meal-planner/:id"
          element={
            <MealSlotSheet
              date="2026-09-01"
              slot="DINNER"
              planId="mp1"
              canWrite={canWrite}
              onAdd={onAdd}
              onClose={onClose}
            />
          }
        />
        <Route path="/recipes" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
    { wrapper: QueryWrapper },
  );
}

/** The suggested and all lists, inside the recipe tab's own panel. */
function recipeLists() {
  const recipeTab = screen.getAllByRole("tabpanel")[0];
  return within(recipeTab).getAllByRole("tabpanel", { hidden: true });
}

function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }));
}

describe("MealSlotSheet — an empty picker is not a dead end", () => {
  it("offers a way to create a recipe and a way out when there are none", () => {
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: { items: [], total: 0 },
      isError: false,
      refetch: vi.fn(),
    });
    const onClose = vi.fn();
    renderModal(onClose);

    // The modal lands on the "all" tab when nothing is suggested.
    expect(screen.getByText("No recipes yet")).toBeInTheDocument();
    expect(
      screen.getByText("Create your first recipe to get started"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();

    // The two doors sit under the message, not in its row: at 390 the empty
    // state was squeezed to two words a line beside them.
    expect(
      screen.getByRole("button", { name: "Cancel" }).parentElement,
    ).toHaveClass("mt-3");

    fireEvent.click(screen.getByRole("button", { name: "New recipe" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/recipes?new=1");
  });

  it("keeps a long recipe name inside its row", () => {
    const long = "N".repeat(80);
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: {
        items: [
          {
            id: "r-long",
            name: long,
            image_url: null,
            ingredients_total: 1,
            ingredients_available: 1,
          },
        ],
        total: 1,
      },
      isError: false,
      refetch: vi.fn(),
    });
    renderModal();

    const name = screen.getByText(long);
    expect(name).toHaveClass("row-name");
    expect(name.closest("button")).toHaveClass("min-w-0", "max-w-full");
  });

  it("keeps the exit visible when a search finds nothing", () => {
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: { items: [], total: 0 },
      isError: false,
      refetch: vi.fn(),
    });
    const onClose = vi.fn();
    renderModal(onClose);

    fireEvent.change(screen.getByLabelText(/Search recipes/), {
      target: { value: "zzz" },
    });

    expect(
      screen.getByText("No recipes match your search"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New recipe" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("does not offer creating a recipe to a reader who cannot write", () => {
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: { items: [], total: 0 },
      isError: false,
      refetch: vi.fn(),
    });
    renderModal(vi.fn(), false);

    expect(
      screen.queryByRole("button", { name: "New recipe" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
});

describe("MealSlotSheet — a recipe without a photo", () => {
  it("shows the module's icon instead of an empty square that reads as loading", () => {
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: {
        items: [
          { id: "r1", name: "Plain rice", image_url: null },
          { id: "r2", name: "Soup", image_url: null },
        ],
        total: 2,
      },
      isError: false,
      refetch: vi.fn(),
    });
    renderModal();

    const row = screen.getAllByRole("button", { name: /Plain rice/ })[0];
    // A bare `bg-surface-inset` square beside rows that do have a photo read
    // as a thumbnail that had not arrived.
    expect(row.querySelector(".lucide-chef-hat")).not.toBeNull();
  });
});

describe("MealSlotSheet — a failed suggestions read", () => {
  it("says it failed, with a retry, instead of 'No suggestions for this slot'", () => {
    const refetch = vi.fn();
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("Request failed with status code 500"),
      refetch,
    });
    mocks.useRecipes.mockReturnValue({
      data: { items: [], total: 0 },
      isError: false,
      refetch: vi.fn(),
    });
    renderModal(vi.fn());

    expect(
      screen.queryByText("No suggestions for this slot"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe("MealSlotSheet — one height for both lists", () => {
  function twoLists() {
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [
        {
          recipe_id: "r1",
          recipe_name: "Plain rice",
          image_url: null,
          match_percent: 100,
          missing_ingredients: [],
        },
      ],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: {
        items: [
          { id: "r1", name: "Plain rice", image_url: null },
          { id: "r2", name: "Soup", image_url: null },
          { id: "r3", name: "Stew", image_url: null },
        ],
        total: 3,
      },
      isError: false,
      refetch: vi.fn(),
    });
  }

  it("keeps both lists mounted in one grid cell, so the sheet does not jump between tabs", () => {
    twoLists();
    renderModal();

    // Both lists stay in the layout, one over the other, and the cell is as tall
    // as the taller, so the dialog does not move on every switch.
    const panels = recipeLists();
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      expect(panel.className).toContain("col-start-1");
      expect(panel.parentElement?.className).toContain("grid");
    }
  });

  it("opens the other list at its top, not where this one was scrolled to", () => {
    twoLists();
    renderModal();
    const scroller = recipeLists()[0].parentElement
      ?.parentElement as HTMLElement;
    scroller.scrollTop = 120;

    fireEvent.mouseDown(screen.getByRole("tab", { name: "All Recipes" }));

    expect(scroller.scrollTop).toBe(0);
  });
});

describe("MealSlotSheet — the All Recipes tab states what is on the shelf", () => {
  it("writes the same coverage on a listed recipe as the suggestions do", () => {
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: {
        items: [
          {
            id: "r1",
            name: "Soup",
            image_url: null,
            ingredients_available: 2,
            ingredients_total: 5,
          },
          {
            id: "r2",
            name: "Water",
            image_url: null,
            ingredients_available: 0,
            ingredients_total: 0,
          },
        ],
        total: 2,
      },
      isError: false,
      refetch: vi.fn(),
    });
    renderModal();

    const soup = screen.getByRole("button", { name: /Soup/ });
    expect(soup).toHaveTextContent(/2/);
    expect(soup).toHaveTextContent(/5/);
    // A recipe with no counted ingredients has nothing to state.
    expect(screen.getByRole("button", { name: /Water/ })).not.toHaveTextContent(
      /\d/,
    );
  });
});

describe("MealSlotSheet — a note", () => {
  beforeEach(() => {
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: { items: [], total: 0 },
      isError: false,
      refetch: vi.fn(),
    });
  });

  it("names the day and the meal it is filling", () => {
    renderModal();

    expect(
      screen.getByRole("dialog", { name: "Tuesday, dinner" }),
    ).toBeInTheDocument();
  });

  it("takes a ready phrase and adds it as the meal", () => {
    const onAdd = vi.fn();
    renderModal(vi.fn(), true, onAdd);
    openTab("Note");

    const add = screen.getByRole("button", { name: "Add to plan" });
    expect(add).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Eating out" }));
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue(
      "Eating out",
    );
    fireEvent.click(add);

    expect(onAdd).toHaveBeenCalledWith({ notes: "Eating out" });
  });
});

describe("MealSlotSheet — a product", () => {
  beforeEach(() => {
    signInWith(["recipes:read", "recipes:write", "items:read"]);
    mocks.isModuleEnabled.mockReturnValue(true);
    mocks.useFlatUoms.mockReturnValue({
      data: [
        { id: "g", symbol: "g", category_id: "weight" },
        { id: "kg", symbol: "kg", category_id: "weight" },
        { id: "l", symbol: "l", category_id: "volume" },
      ],
      isError: false,
    });
    mocks.useMealPlanSuggestions.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    mocks.useRecipes.mockReturnValue({
      data: { items: [], total: 0 },
      isError: false,
      refetch: vi.fn(),
    });
    mocks.searchProducts.mockResolvedValue([
      { id: "flour", name: "Flour", uom_id: "g" },
      { id: "milk", name: "Flat milk", uom_id: "l" },
    ]);
    mocks.getItems.mockResolvedValue({
      items: [
        {
          template_id: "flour",
          uom_id: "g",
          quantity: "100",
          location_id: "fridge",
          packs: { ids: ["a", "b"], quantity: "300", places: 1 },
        },
      ],
    });
  });
  afterEach(signOut);

  async function search(term: string) {
    openTab("Product");
    fireEvent.change(screen.getByLabelText("Search products…"), {
      target: { value: term },
    });
    return screen.findByRole("button", { name: /Flour/ });
  }

  it("says where each match is and how much there is, or that there is none", async () => {
    renderModal();
    const flour = await search("fl");

    expect(
      await screen.findByText("Fridge · you have 300 g"),
    ).toBeInTheDocument();
    expect(flour).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByText("none at home, goes on the shopping list"),
    ).toBeInTheDocument();
  });

  it("does not promise a shopping list the home does not have", async () => {
    mocks.isModuleEnabled.mockReturnValue(false);
    renderModal();
    await search("fl");

    expect(await screen.findByText("none at home")).toBeInTheDocument();
  });

  it("says the stock could not be read, and asks again", async () => {
    mocks.getItems.mockRejectedValue(new Error("boom"));
    renderModal();
    await search("fl");

    const alert = await screen.findByRole("alert");
    expect(screen.queryByText(/none at home/)).not.toBeInTheDocument();
    mocks.getItems.mockClear();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(mocks.getItems).toHaveBeenCalled());
  });

  it("says the units could not be read", async () => {
    const refetch = vi.fn();
    mocks.useFlatUoms.mockReturnValue({
      data: undefined,
      isError: true,
      error: new Error("boom"),
      refetch,
    });
    renderModal();
    fireEvent.click(await search("fl"));

    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("adds the picked product in the chosen amount and unit", async () => {
    const onAdd = vi.fn();
    renderModal(vi.fn(), true, onAdd);
    fireEvent.click(await search("fl"));

    // Only units that convert into the product's own are offered.
    const unit = screen.getByRole("combobox", { name: "Unit" });
    expect(
      within(unit)
        .getAllByRole("option")
        .map((option) => (option as HTMLOptionElement).value),
    ).toEqual(["g", "kg"]);
    fireEvent.change(unit, { target: { value: "kg" } });
    fireEvent.change(screen.getByLabelText(/How much/), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add to plan" }));

    expect(onAdd).toHaveBeenCalledWith({
      template_id: "flour",
      quantity: "2",
      uom_id: "kg",
    });
  });

  it("drops the choice when the search changes, so nothing unseen is added", async () => {
    renderModal();
    fireEvent.click(await search("fl"));
    expect(screen.getByRole("button", { name: "Add to plan" })).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Search products…"), {
      target: { value: "flo" },
    });

    expect(screen.getByRole("button", { name: "Add to plan" })).toBeDisabled();
  });
});
