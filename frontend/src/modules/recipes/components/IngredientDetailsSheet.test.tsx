import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { signInWith, signOut } from "@/test/auth";
import { renderWithProviders } from "@/test/utils";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import type { Uom, UomCategory } from "@/types";
import { IngredientDetailsSheet } from "./IngredientDetailsSheet";

const mocks = vi.hoisted(() => ({
  categories: [] as UomCategory[],
  exclusions: [] as { id: string; name_normalized: string }[],
  exclusionsFailed: false,
  exclude: vi.fn(),
  include: vi.fn(),
  addToList: vi.fn(),
  shoppingLists: true,
}));

vi.mock("../hooks/useMealPlans", () => ({
  useShoppingExclusions: () => ({
    data: mocks.exclusionsFailed ? undefined : mocks.exclusions,
    isError: mocks.exclusionsFailed,
    refetch: vi.fn(),
  }),
  useCreateShoppingExclusion: () => ({
    mutate: mocks.exclude,
    isPending: false,
  }),
  useDeleteShoppingExclusion: () => ({
    mutate: mocks.include,
    isPending: false,
  }),
}));
vi.mock("../hooks/useRecipes", () => ({
  useLinkIngredientTemplate: () => ({ mutateAsync: vi.fn() }),
  useAddToShoppingList: () => ({
    mutateAsync: mocks.addToList,
    isPending: false,
  }),
  useOpenShoppingLists: () => ({ data: [{ id: "list-1", name: "Week" }] }),
  useRecipeAvailability: () => ({ data: undefined }),
}));
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({ isModuleEnabled: () => mocks.shoppingLists }),
}));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useUoms: () => ({ data: mocks.categories }),
}));

function category(name: string, symbol: string): UomCategory {
  return {
    id: name,
    name,
    uoms: [{ id: symbol, category_id: name, name: symbol, symbol } as Uom],
  } as UomCategory;
}

const base: IngredientAvailability = {
  ingredient_id: "i1",
  name: "dashi stock",
  required_quantity: 300,
  required_uom: "ml",
  status: "available",
  match_type: "exact",
  is_linked: true,
  is_spice: false,
  excluded: false,
  quantities_comparable: true,
  available_quantity: null,
  available_uom: null,
  best_item: null,
  alternative_items: [],
  display_text: null,
  original_quantity: null,
  original_unit_text: null,
};

const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

const shelf = {
  item_id: "item-1",
  available_quantity: 2,
  uom_symbol: "pcs",
  expiry_date: tomorrow,
  location: "Pantry",
  fefo_days_left: 1,
  expired: false,
};

/** Two pieces on the shelf, 300 ml asked. */
const incomparable: Partial<IngredientAvailability> = {
  status: "incomparable",
  match_type: "fuzzy",
  is_linked: false,
  quantities_comparable: false,
  available_quantity: 2,
  available_uom: "pcs",
  stock_product_name: "Chicken stock",
  best_item: shelf,
};

function show(ingredient: Partial<IngredientAvailability>) {
  renderWithProviders(
    <IngredientDetailsSheet
      ingredient={{ ...base, ...ingredient }}
      recipeId="r1"
      activeServings={4}
      onClose={vi.fn()}
    />,
  );
  return screen.getByTestId("ingredient-details");
}

const button = (name: RegExp) => screen.queryByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  signInWith(["recipes:read", "recipes:write", "items:write"]);
  mocks.categories = [
    category("Unit", "pcs"),
    category("Weight", "kg"),
    category("Volume", "l"),
  ];
  mocks.exclusions = [];
  mocks.exclusionsFailed = false;
  mocks.shoppingLists = true;
});
afterEach(() => signOut());

describe("IngredientDetailsSheet — what it says", () => {
  it("names the product on the shelf, how much, where and until when", () => {
    const details = show(incomparable);

    expect(
      screen.getByRole("dialog", { name: "dashi stock · 300 ml" }),
    ).toBeInTheDocument();
    expect(details).toHaveTextContent("In stock: Chicken stock, 2 pcs.");
    expect(details).toHaveTextContent("Pantry");
    expect(details).toHaveTextContent(/Short shelf life/);
    expect(details).toHaveTextContent("Cannot be compared");
    expect(details).toHaveTextContent(
      "Matched by name, not linked to a product",
    );
  });

  it("gives the figure counted against stock where it differs from the recipe's", () => {
    const details = show({
      required_quantity: 2.25,
      required_uom: "g",
      original_quantity: 0.75,
      original_unit_text: "tsp",
      original_unit_symbol: "tsp",
    });
    expect(details).toHaveTextContent("Counts as 2¼ g of stock");
  });

  it("does not repeat an amount that is the same on both sides", () => {
    show({});
    expect(screen.queryByTestId("counts-as")).not.toBeInTheDocument();
  });

  it("says a half piece is counted as a whole one", () => {
    const details = show({
      required_quantity: 1,
      required_quantity_unrounded: 0.5,
      required_uom: "pcs",
    });
    expect(
      screen.getByRole("dialog", { name: "dashi stock · ½ pcs." }),
    ).toBeInTheDocument();
    expect(details).toHaveTextContent("Counts as 1 pcs. of stock");
  });

  it("says how much is lacking when the shelf holds a part", () => {
    show({
      status: "insufficient",
      available_quantity: 292,
      available_uom: "ml",
      short_quantity: 8,
      best_item: shelf,
    });
    expect(screen.getByTestId("in-stock")).toHaveTextContent("292 ml");
    expect(screen.getByTestId("short-by")).toHaveTextContent("Missing: 8 ml");
  });

  it("shows a pack past its date with its own amount, as expired", () => {
    const details = show({
      status: "missing",
      available_quantity: 0,
      available_uom: "ml",
      best_item: { ...shelf, expired: true, fefo_days_left: -2 },
    });
    expect(screen.getByTestId("in-stock")).toHaveTextContent("2 pcs.");
    expect(details).toHaveTextContent(/Expired/);
    expect(details).not.toHaveTextContent(/Short shelf life/);
  });

  it("gives the date of a pack nothing presses to use first", () => {
    const details = show({
      ...incomparable,
      best_item: { ...shelf, fefo_days_left: null },
    });
    expect(details).toHaveTextContent(
      new RegExp(`Expiry date: .*${tomorrow.slice(0, 4)}`),
    );
    expect(details).not.toHaveTextContent(/Short shelf life/);
  });

  it("names the linked product of a line renamed over it", () => {
    const details = show({ status: "missing", template_name: "Dashi 1 l" });
    expect(details).toHaveTextContent("Linked product: Dashi 1 l");
  });
});

describe("IngredientDetailsSheet — what it offers", () => {
  it("leads to the product's form for the weight or volume of a piece", () => {
    show(incomparable);
    expect(
      screen.getByRole("link", { name: /weight or volume per piece/i }),
    ).toHaveAttribute("href", "/inventory/items/item-1");
  });

  it.each(["kg", "l"])(
    "asks for the line in %s where the stock is kept in it",
    (unit) => {
      const details = show({ ...incomparable, available_uom: unit });
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(details).toHaveTextContent(`Stock is kept in ${unit}`);
    },
  );

  it("offers no product form to someone who cannot change products", () => {
    signInWith(["recipes:read", "recipes:write"]);
    show(incomparable);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("puts this ingredient alone on the shopping list", async () => {
    mocks.addToList.mockResolvedValue({
      shopping_list_id: "list-1",
      added_count: 1,
    });
    show(incomparable);

    await userEvent.click(button(/add to shopping list/i)!);

    await waitFor(() =>
      expect(mocks.addToList).toHaveBeenCalledWith({
        servings: 4,
        shopping_list_id: "list-1",
        ingredient_id: "i1",
      }),
    );
  });

  it.each([
    ["there is enough of it", {}],
    ["it is always at home", { ...incomparable, excluded: true }],
  ])("offers no shopping when %s", (_, ingredient) => {
    show(ingredient);
    expect(button(/add to shopping list/i)).not.toBeInTheDocument();
  });

  it("offers no shopping while the shopping lists are off", () => {
    mocks.shoppingLists = false;
    show({ status: "missing" });
    expect(button(/add to shopping list/i)).not.toBeInTheDocument();
  });

  it("offers the link to an ingredient that has no product", () => {
    show({ status: "unknown", is_linked: false, match_type: null });
    expect(button(/^link to product$/i)).toBeInTheDocument();
  });

  it("opens the product search with the focus in it, so Escape closes it", async () => {
    show({});
    await userEvent.click(button(/choose another product/i)!);

    const search = await screen.findByTestId("ingredient-link-search-input");
    expect(search).toHaveValue("dashi stock");
    expect(search).toHaveFocus();
  });

  it("marks the ingredient as always at home", async () => {
    show({});
    await userEvent.click(button(/^always at home$/i)!);
    expect(mocks.exclude.mock.calls[0][0]).toMatchObject({
      name: "dashi stock",
    });
  });

  it("takes the always-at-home mark back", async () => {
    mocks.exclusions = [{ id: "ex-1", name_normalized: "dashi stock" }];
    show({ excluded: true });
    await userEvent.click(button(/not always at home/i)!);
    expect(mocks.include.mock.calls[0][0]).toBe("ex-1");
  });

  it("offers a retry when the always-at-home marks did not load", () => {
    mocks.exclusionsFailed = true;
    show({});
    expect(button(/always at home/i)).not.toBeInTheDocument();
    expect(button(/try again/i)).toBeInTheDocument();
  });

  it("shows a reader the facts and no control but the way out", () => {
    signInWith(["recipes:read"]);
    const details = show(incomparable);
    expect(details).toHaveTextContent("Chicken stock");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(button(/close/i)).toBeInTheDocument();
  });
});
