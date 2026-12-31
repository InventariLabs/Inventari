import { StrictMode, useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { queryKeys } from "@/hooks/queries/keys";
import RecipeForm from "./RecipeForm";
import { recipesApi } from "@/modules/recipes/api/recipes";
import type { IngredientDefaultLookupResponse } from "@/modules/recipes/types/nutrition-defaults";
import type { RecipeIngredient } from "@/modules/recipes/types/core";

vi.mock("../hooks/useIngredientDefaults", () => ({
  useDebouncedIngredientLookup: () => vi.fn(),
}));

const image = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn() }));

vi.mock("../hooks/useRecipes", () => ({
  useUploadRecipeImage: () => ({ mutate: image.upload, isPending: false }),
  useDeleteRecipeImage: () => ({ mutate: image.remove }),
}));

// The ingredient rows read the conversion table for their household units;
// these tests are about the form around them.
vi.mock("../hooks/useUnitConversions", () => ({
  useUnitConversions: () => ({ data: [] }),
}));

// The advanced row fields mount the "always at home" toggle, whose shopping
// exclusions need the modules context this render does not carry.
vi.mock("../hooks/useMealPlans", () => ({
  useShoppingExclusions: () => ({ data: [], isLoading: false }),
  useCreateShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
}));

function renderForm(
  props: React.ComponentProps<typeof RecipeForm>,
  options?: { strict?: boolean; seedUoms?: boolean; seedKilogram?: boolean },
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (options?.seedUoms) {
    client.setQueryData(queryKeys.uoms.categories, [
      {
        id: "weight",
        name: "Weight",
        uoms: [
          {
            id: "gram",
            category_id: "weight",
            name: "Gram",
            symbol: "g",
            factor: 1,
            is_reference: true,
          },
          ...(options.seedKilogram
            ? [
                {
                  id: "kilogram",
                  category_id: "weight",
                  name: "Kilogram",
                  symbol: "kg",
                  factor: 1000,
                  is_reference: false,
                },
              ]
            : []),
        ],
      },
    ]);
  }
  const form = (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
          <RecipeForm {...props} />
        </PageHeaderContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return render(options?.strict ? <StrictMode>{form}</StrictMode> : form);
}

/** The form under a header that draws what it is handed, as the shell does. */
function FormUnderHeader() {
  const [data, setHeader] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader }}>
      <PageHeader {...data} />
      <RecipeForm onSubmit={vi.fn()} onCancel={vi.fn()} />
    </PageHeaderContext.Provider>
  );
}

/** A change somebody made, so that Save has something to write. */
const rename = () =>
  fireEvent.change(screen.getByRole("textbox", { name: "Recipe name" }), {
    target: { value: "Renamed" },
  });

const openOptions = (line = 0) =>
  fireEvent.click(
    screen.getAllByRole("button", { name: /^More options:/ })[line],
  );

const cancel = () =>
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
});

describe("RecipeForm — leaving a filled page", () => {
  const fillIn = () =>
    fireEvent.change(screen.getByPlaceholderText("e.g. Pasta Bolognese"), {
      target: { value: "Grandmother's pierogi" },
    });

  it("asks before the link to the level above discards what was typed", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/recipes/new"]}>
          <Routes>
            <Route path="/recipes" element={<p>The list</p>} />
            <Route path="/recipes/new" element={<FormUnderHeader />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fillIn();

    fireEvent.click(screen.getByRole("link", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("The list")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "Back" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Leave anyway" }),
    );
    expect(await screen.findByText("The list")).toBeInTheDocument();
  });

  it("asks before the Cancel button discards it, and leaves on confirmation", () => {
    const onCancel = vi.fn();
    renderForm({ onSubmit: vi.fn(), onCancel });
    fillIn();

    cancel();
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("does not ask when nothing was typed", () => {
    const onCancel = vi.fn();
    renderForm({ onSubmit: vi.fn(), onCancel });

    cancel();

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("RecipeForm — the page's title", () => {
  it("is the one h1, where the shell draws none", () => {
    renderForm({ onSubmit: vi.fn(), onCancel: vi.fn() });

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("RecipeForm — photo", () => {
  it("hands the picked photo to onSubmit in create mode", async () => {
    const onSubmit = vi.fn();
    renderForm({ onSubmit, onCancel: vi.fn() });

    // Photo section present with the empty placeholder
    expect(screen.getByText("No photo yet")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("e.g. Pasta Bolognese"), {
      target: { value: "Pancakes" },
    });

    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Add photo"), {
      target: { files: [file] },
    });

    // Local preview appears
    await waitFor(() => {
      expect(screen.getByAltText("Photo")).toHaveAttribute(
        "src",
        "blob:preview",
      );
    });

    fireEvent.click(screen.getByText("Save"));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][1]).toBe(file);
  });

  it("uploads straight to the recipe in edit mode", async () => {
    const onSubmit = vi.fn();
    renderForm({
      initial: { id: "r1", name: "Existing", image_url: "http://img/1" },
      onSubmit,
      onCancel: vi.fn(),
    });

    // Existing photo is shown
    expect(screen.getByAltText("Photo")).toHaveAttribute("src", "http://img/1");

    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Change photo"), {
      target: { files: [file] },
    });
  });

  it("leaves a refused upload and delete in edit mode to the factory's toast", () => {
    // Nothing awaits either one, so `mutate` with no `onError` of its own:
    // the mutation factory says the refusal. The catch that stood here once
    // said nothing, trusting a parent toast that never came.
    renderForm({
      initial: { id: "r1", name: "Existing", image_url: "http://img/1" },
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
    });

    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Change photo"), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete photo" }));

    expect(image.upload).toHaveBeenCalledWith({ id: "r1", file });
    expect(image.upload.mock.calls[0]).toHaveLength(1);
    expect(image.remove).toHaveBeenCalledWith("r1");
    expect(image.remove.mock.calls[0]).toHaveLength(1);
  });
});

describe("RecipeForm — the ingredient amounts", () => {
  it("opens a saved quantity as the amount, without the stored zeros", () => {
    // The API sends the column's three places ("100.000"); a Polish browser
    // shows that as "100,000" and an English reader takes it for a hundred
    // thousand grams.
    const row = (id: string, name: string, quantity: string) => ({
      id,
      recipe_id: "r1",
      name,
      template_id: null,
      ingredient_group_name: null,
      quantity,
      uom_id: "uom-g",
      uom_symbol: "g",
      is_optional: false,
      is_spice: false,
      picking_skip: null,
      sort_order: 0,
      calories_kcal_per_100g: null,
      display_text: null,
      original_quantity: null,
      original_unit_text: null,
      price: null,
      price_uom_id: null,
      price_currency: null,
      allergens: [],
    });
    renderForm({
      initial: {
        id: "r1",
        name: "Pudding",
        servings: 2,
        ingredients: [
          row("ing-1", "Rice", "100.000"),
          row("ing-2", "Milk", "500.000"),
          row("ing-3", "Cinnamon", "0.250"),
        ],
      },
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
    });

    const values = screen
      .getAllByRole("spinbutton", { name: "Quantity" })
      .map((input) => (input as HTMLInputElement).value);
    expect(values).toEqual(["100", "500", "0.25"]);
  });

  it("names the ingredient quantity field the row does not label visibly", () => {
    renderForm({ onSubmit: vi.fn(), onCancel: vi.fn() });

    // The repeating row carries no visible label — the column position says
    // it to the eye; the field must still say it to the tree.
    expect(
      screen.getByRole("spinbutton", { name: "Quantity" }),
    ).toBeInTheDocument();
  });
});

describe("RecipeForm — a saved line's source measure", () => {
  const imported = {
    id: "ing-1",
    recipe_id: "r1",
    name: "parsley",
    template_id: null,
    ingredient_group_name: null,
    quantity: "30.000",
    uom_id: "uom-ml",
    uom_symbol: "ml",
    is_optional: false,
    is_spice: false,
    picking_skip: null,
    sort_order: 0,
    calories_kcal_per_100g: null,
    display_text: "parsley - 2 tbsp",
    original_quantity: "2.000",
    original_unit_text: "tbsp",
    price: null,
    price_uom_id: null,
    price_currency: null,
    allergens: [],
  };

  function saved(amount?: string) {
    const onSubmit = vi.fn();
    renderForm({
      initial: {
        id: "r1",
        name: "Rice",
        servings: 4,
        ingredients: [imported],
      },
      onSubmit,
      onCancel: vi.fn(),
    });
    if (amount)
      fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity" }), {
        target: { value: amount },
      });
    else rename();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    return onSubmit.mock.calls[0][0].ingredients[0];
  }

  it("follows the amount typed over it", () => {
    expect(saved("45")).toMatchObject({
      quantity: 45,
      original_quantity: 3,
      original_unit_text: "tbsp",
      display_text: null,
    });
  });

  it("stays as it was on a line nobody touched", () => {
    const line = saved();
    expect(line).toMatchObject({
      original_quantity: 2,
      original_unit_text: "tbsp",
    });
    expect(line).not.toHaveProperty("measuredAs");
  });
});

describe("RecipeForm — scaling", () => {
  it("scales the amounts once the servings change, on request", () => {
    renderForm({ onSubmit: vi.fn(), onCancel: vi.fn() });
    const amount = screen.getByRole("spinbutton", { name: "Quantity" });
    fireEvent.change(amount, { target: { value: "150" } });
    expect(
      screen.queryByRole("button", { name: "Scale ingredients" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Increase servings" }));
    fireEvent.click(screen.getByRole("button", { name: "Scale ingredients" }));

    expect(amount).toHaveValue(300);
  });
});

describe("RecipeForm — new ingredient picking", () => {
  it("leaves a new ingredient to the picking heuristic", async () => {
    const onSubmit = vi.fn();
    renderForm({ onSubmit, onCancel: vi.fn() }, { seedUoms: true });

    fireEvent.change(screen.getByPlaceholderText("e.g. Pasta Bolognese"), {
      target: { value: "Soup" },
    });
    fireEvent.change(screen.getByLabelText("Ingredient name"), {
      target: { value: "Pepper" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity" }), {
      target: { value: "5" },
    });
    const unit = await screen.findByRole("button", { name: "Unit…" });
    await waitFor(() => expect(unit).toBeEnabled());
    await userEvent.click(unit);
    await userEvent.click(await screen.findByRole("button", { name: /gram/i }));
    fireEvent.click(screen.getByText("Save"));

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0].ingredients[0].picking_skip).toBeNull();
  });
});

describe("RecipeForm — ingredient identity on edit", () => {
  it("sends each existing ingredient back with its id", () => {
    const onSubmit = vi.fn();
    renderForm({
      initial: {
        id: "r1",
        name: "Bread",
        servings: 2,
        ingredients: [
          {
            id: "ing-1",
            recipe_id: "r1",
            name: "Flour",
            template_id: null,
            ingredient_group_name: null,
            quantity: "200",
            uom_id: "uom-g",
            uom_symbol: "g",
            is_optional: false,
            is_spice: false,
            picking_skip: null,
            sort_order: 0,
            calories_kcal_per_100g: null,
            display_text: null,
            original_quantity: null,
            original_unit_text: null,
            price: null,
            price_uom_id: null,
            price_currency: null,
            allergens: [],
          },
        ],
      },
      onSubmit,
      onCancel: vi.fn(),
    });

    rename();
    fireEvent.click(screen.getByText("Save"));

    // Without the id the backend cannot tell an edit from a replacement, and
    // replacing the row detaches the picking sessions that consumed it.
    expect(onSubmit.mock.calls[0][0].ingredients[0].id).toBe("ing-1");
  });

  it("keeps an ingredient's automatic picking override (null) when saved unchanged", () => {
    const onSubmit = vi.fn();
    renderForm({
      initial: {
        id: "r1",
        name: "Bread",
        servings: 2,
        ingredients: [
          {
            id: "ing-1",
            recipe_id: "r1",
            name: "Black pepper",
            template_id: null,
            ingredient_group_name: null,
            quantity: "5",
            uom_id: "uom-g",
            uom_symbol: "g",
            is_optional: false,
            is_spice: false,
            picking_skip: null,
            sort_order: 0,
            calories_kcal_per_100g: null,
            display_text: null,
            original_quantity: null,
            original_unit_text: null,
            price: null,
            price_uom_id: null,
            price_currency: null,
            allergens: [],
          },
        ],
      },
      onSubmit,
      onCancel: vi.fn(),
    });

    rename();
    fireEvent.click(screen.getByText("Save"));

    // null leaves the call to the server's heuristic; false would pin the row
    // as "never skip" and change what the picking session shows.
    expect(onSubmit.mock.calls[0][0].ingredients[0].picking_skip).toBeNull();
  });
});

describe("RecipeForm — an amount needs a unit", () => {
  it("refuses to save an ingredient line with a quantity and no unit", () => {
    // "Salt, 1" with the unit left unchosen was saved, and became
    // "Uncountable 1" on the recipe and "1 —" on the shopping list.
    const onSubmit = vi.fn();
    renderForm({
      initial: {
        id: "r2",
        name: "QA No Unit",
        servings: 1,
        ingredients: [
          {
            id: "ing-salt",
            recipe_id: "r2",
            name: "Salt",
            template_id: null,
            ingredient_group_name: null,
            quantity: "1",
            uom_id: null,
            uom_symbol: null,
            is_optional: false,
            is_spice: false,
            picking_skip: null,
            sort_order: 0,
            calories_kcal_per_100g: null,
            display_text: null,
            original_quantity: null,
            original_unit_text: null,
            price: null,
            price_uom_id: null,
            price_currency: null,
            allergens: [],
          },
        ],
      },
      onSubmit,
      onCancel: vi.fn(),
    });

    rename();
    fireEvent.click(screen.getByText("Save"));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Choose a unit")).toBeInTheDocument();
  });
});

describe("RecipeForm — clearing a field saves it as empty", () => {
  // The four clearable fields go out as `null` when emptied, so the server's
  // exclude_unset does not keep the old values and a recipe drops them.
  const initial = {
    id: "r1",
    organization_id: "o1",
    created_by: "u1",
    name: "Pierogi",
    description: "Old description",
    instructions: "Old instructions",
    servings: 4,
    prep_time_minutes: 30,
    image_url: null,
    source_url: null,
    tags: ["dinner"],
    is_favorite: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ingredients: [],
    allergens: [],
  } as React.ComponentProps<typeof RecipeForm>["initial"];

  it("sends explicit nulls for cleared description, instructions, prep time and tags", async () => {
    const onSubmit = vi.fn();
    renderForm({ initial, onSubmit, onCancel: vi.fn() });

    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Instructions text" }),
      { target: { value: "" } },
    );
    fireEvent.change(screen.getByLabelText("Prep time (min)"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove tag dinner" }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.description).toBeNull();
    expect(payload.instructions).toBeNull();
    expect(payload.prep_time_minutes).toBeNull();
    expect(payload.tags).toBeNull();
    // The untouched required fields keep their values.
    expect(payload.name).toBe("Pierogi");
    expect(payload.servings).toBe(4);
  });
});

describe("RecipeForm — zero is a value", () => {
  it("saves a typed price and calorie value of 0 as 0", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm(
      {
        initial: {
          id: "r1",
          name: "Tea",
          servings: 1,
          ingredients: [
            {
              id: "ing-water",
              recipe_id: "r1",
              // One letter: too short for the defaults lookup.
              name: "W",
              template_id: null,
              ingredient_group_name: null,
              quantity: "1",
              uom_id: "gram",
              uom_symbol: "g",
              is_optional: false,
              is_spice: false,
              picking_skip: null,
              sort_order: 0,
              calories_kcal_per_100g: null,
              display_text: null,
              original_quantity: null,
              original_unit_text: null,
              price: null,
              price_uom_id: null,
              price_currency: null,
              allergens: [],
            },
          ],
        },
        onSubmit,
        onCancel: vi.fn(),
      },
      { seedUoms: true },
    );

    await user.click(screen.getByRole("button", { name: /^More options:/ }));
    await user.type(screen.getByLabelText("kcal/100g"), "0");
    await user.type(screen.getByLabelText("Price"), "0");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const [saved] = onSubmit.mock.calls[0][0].ingredients;
    expect(saved.calories_kcal_per_100g).toBe(0);
    // Money crosses the API as text (TECHNICAL_DECISIONS §18).
    expect(saved.price).toBe("0");
  });
});

describe("RecipeForm — an ingredient's price names its unit", () => {
  const curingSalt = (
    overrides: Partial<RecipeIngredient> = {},
  ): RecipeIngredient => ({
    id: "ing-salt",
    recipe_id: "r1",
    // One letter: too short for the defaults lookup.
    name: "S",
    template_id: null,
    ingredient_group_name: null,
    quantity: "220.000",
    uom_id: "gram",
    uom_symbol: "g",
    is_optional: false,
    is_spice: false,
    picking_skip: null,
    sort_order: 0,
    calories_kcal_per_100g: null,
    display_text: null,
    original_quantity: null,
    original_unit_text: null,
    price: null,
    price_uom_id: null,
    price_currency: null,
    allergens: [],
    ...overrides,
  });

  async function saved(ingredient: RecipeIngredient) {
    const onSubmit = vi.fn();
    renderForm(
      {
        initial: {
          id: "r1",
          name: "Kielbasa",
          servings: 1,
          ingredients: [ingredient],
        },
        onSubmit,
        onCancel: vi.fn(),
      },
      { seedUoms: true, seedKilogram: true },
    );
    return onSubmit;
  }

  it("sends 4 typed for 1 kg on a gram line as 4 per kilogram, in text", async () => {
    const user = userEvent.setup();
    const onSubmit = await saved(curingSalt());

    await user.click(screen.getByRole("button", { name: /^More options:/ }));
    await user.type(screen.getByLabelText("Price"), "4");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const [ingredient] = onSubmit.mock.calls[0][0].ingredients;
    expect(ingredient.price_uom_id).toBe("kilogram");
    expect(ingredient.price).toBe("4");
  });

  it("keeps the unit a stored price is per when the line moves to another unit", async () => {
    // A price stored without a unit of its own is per the line's unit as it
    // was loaded: writing the line in kilograms must not make 2 a gram read
    // as 2 a kilogram.
    const user = userEvent.setup();
    const onSubmit = await saved(curingSalt({ price: "2.0000" }));

    const unit = await screen.findByRole("button", { name: /unit g/i });
    await waitFor(() => expect(unit).toBeEnabled());
    await user.click(unit);
    await user.click(await screen.findByRole("button", { name: /kilogram/i }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const [ingredient] = onSubmit.mock.calls[0][0].ingredients;
    expect(ingredient.uom_id).toBe("kilogram");
    expect(ingredient.price_uom_id).toBe("gram");
    expect(ingredient.price).toBe("2");
  });

  it("sends no unit for a price nobody typed", async () => {
    const user = userEvent.setup();
    const onSubmit = await saved(curingSalt());
    rename();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const [ingredient] = onSubmit.mock.calls[0][0].ingredients;
    expect(ingredient.price).toBeNull();
    expect(ingredient.price_uom_id).toBeNull();
  });

  it("sends a stored price back in the currency it was saved in", async () => {
    // Changing the organization's currency converts nothing, so an untouched
    // price keeps the currency it was typed in.
    const user = userEvent.setup();
    const onSubmit = await saved(
      curingSalt({ price: "3.4900", price_currency: "PLN" }),
    );
    rename();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const [ingredient] = onSubmit.mock.calls[0][0].ingredients;
    expect(ingredient.price).toBe("3.49");
    expect(ingredient.price_currency).toBe("PLN");
  });
});

describe("RecipeForm — ingredient defaults are looked up once", () => {
  // Autofill looks each ingredient up once. A lookup that answers with allergens
  // but no kcal leaves the ingredient in `missing`, and the effect does not depend
  // on the `ingredients` array identity, so a fresh array does not start the
  // lookups again.
  const ingredient = (id: string, name: string, sortOrder: number) => ({
    id,
    recipe_id: "r1",
    name,
    template_id: null,
    ingredient_group_name: null,
    quantity: "200",
    uom_id: null,
    uom_symbol: null,
    is_optional: false,
    is_spice: false,
    picking_skip: null,
    sort_order: sortOrder,
    calories_kcal_per_100g: null,
    display_text: null,
    original_quantity: null,
    original_unit_text: null,
    price: null,
    price_uom_id: null,
    price_currency: null,
    allergens: [],
  });
  const answer = (
    name: string,
    calories: number | null,
    allergens: string[],
  ): IngredientDefaultLookupResponse => ({
    found: calories != null || allergens.length > 0,
    name,
    lang: "en",
    calories_kcal: calories === null ? null : String(calories),
    protein_g: null,
    fat_g: null,
    carbs_g: null,
    fiber_g: null,
    sugar_g: null,
    salt_g: null,
    source: null,
    allergens,
  });

  it("does not treat the defaults it filled in as unsaved changes", async () => {
    // The lookup lands after the sheet is open. The yardstick for "anything to
    // lose" must take those values with it: a recipe nobody touched asked to
    // discard changes on the first Escape.
    const spy = vi
      .spyOn(recipesApi, "lookupIngredientDefault")
      .mockImplementation((name: string) =>
        Promise.resolve(answer(name, 700, ["gluten"])),
      );
    const onCancel = vi.fn();

    try {
      renderForm(
        {
          initial: {
            id: "r1",
            name: "Bread",
            servings: 2,
            ingredients: [ingredient("ing-1", "Butter", 0)],
          },
          onSubmit: vi.fn(),
          onCancel,
        },
        { strict: true },
      );

      fireEvent.click(screen.getByRole("button", { name: /^More options:/ }));
      expect(await screen.findByText("700 kcal/100g")).toBeInTheDocument();
      expect(screen.getByText("1 allergen")).toBeInTheDocument();

      cancel();

      expect(screen.queryByText("Discard changes?")).not.toBeInTheDocument();
      expect(onCancel).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("still asks when the reader changes a default it filled in", async () => {
    // The yardstick follows the defaults only: a value the reader writes over
    // one of them is a change of their own and must still be asked about.
    const spy = vi
      .spyOn(recipesApi, "lookupIngredientDefault")
      .mockImplementation((name: string) =>
        Promise.resolve(answer(name, 700, ["gluten"])),
      );
    const onCancel = vi.fn();

    try {
      renderForm({
        initial: {
          id: "r1",
          name: "Bread",
          servings: 2,
          ingredients: [ingredient("ing-1", "Butter", 0)],
        },
        onSubmit: vi.fn(),
        onCancel,
      });

      fireEvent.click(screen.getByRole("button", { name: /^More options:/ }));
      expect(await screen.findByText("700 kcal/100g")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^Edit kcal:/ }));
      fireEvent.change(screen.getByLabelText("kcal/100g"), {
        target: { value: "900" },
      });
      cancel();

      expect(screen.getByText("Discard changes?")).toBeInTheDocument();
      expect(onCancel).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("fills the answers under StrictMode and asks each ingredient once", async () => {
    // The app mounts inside StrictMode (main.tsx): setup, cleanup, setup in the
    // same commit. Latching a name before its answer arrived burned it — the
    // surviving pass found nothing to ask, the cancelled first pass dropped the
    // fill, and the picker stayed empty while the network was quiet. RTL does
    // not wrap in StrictMode on its own, so this render does.
    const calls: string[] = [];
    const spy = vi
      .spyOn(recipesApi, "lookupIngredientDefault")
      .mockImplementation((name: string) => {
        calls.push(name);
        return Promise.resolve(
          name === "Flour"
            ? answer("Flour", null, ["gluten"])
            : answer(name, 700, []),
        );
      });

    try {
      renderForm(
        {
          initial: {
            id: "r1",
            name: "Bread",
            servings: 2,
            ingredients: [
              ingredient("ing-1", "Flour", 0),
              ingredient("ing-2", "Butter", 1),
            ],
          },
          onSubmit: vi.fn(),
          onCancel: vi.fn(),
        },
        { strict: true },
      );

      await waitFor(() => expect(calls).toEqual(["Flour", "Butter"]));

      fireEvent.click(
        screen.getAllByRole("button", { name: /^More options:/ })[0],
      );
      fireEvent.click(
        screen.getAllByRole("button", { name: /^More options:/ })[1],
      );

      // Both answers landed: allergens-but-no-kcal on the first row, kcal on
      // the second. The burned once-guard asked only the first and applied
      // neither.
      expect(await screen.findByText("1 allergen")).toBeInTheDocument();
      expect(screen.getByText("700 kcal/100g")).toBeInTheDocument();

      // Let the turns a re-armed effect would need pass; the count must hold.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(calls).toEqual(["Flour", "Butter"]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("RecipeForm — field errors", () => {
  it("drops the name error and aria-invalid once a valid name is typed", () => {
    renderForm({ onSubmit: vi.fn(), onCancel: vi.fn() });
    const field = screen.getByPlaceholderText("e.g. Pasta Bolognese");

    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect(screen.getByText("Recipe name is required")).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(field, { target: { value: "Pancakes" } });

    expect(screen.queryByText("Recipe name is required")).toBeNull();
    expect(field).not.toHaveAttribute("aria-invalid", "true");
  });
});

describe("RecipeForm — ingredient groups", () => {
  const line = (
    id: string,
    name: string,
    section: string | null,
    order: number,
  ): RecipeIngredient => ({
    id,
    recipe_id: "r1",
    name,
    template_id: null,
    ingredient_group_name: null,
    section_name: section,
    quantity: "100",
    uom_id: "uom-g",
    uom_symbol: "g",
    is_optional: false,
    is_spice: false,
    picking_skip: null,
    sort_order: order,
    calories_kcal_per_100g: null,
    display_text: null,
    original_quantity: null,
    original_unit_text: null,
    price: null,
    price_uom_id: null,
    price_currency: null,
    allergens: [],
  });

  function renderRecipe(lines: RecipeIngredient[], instructions?: string) {
    const onSubmit =
      vi.fn<React.ComponentProps<typeof RecipeForm>["onSubmit"]>();
    renderForm({
      initial: {
        id: "r1",
        name: "Pierogi",
        servings: 2,
        instructions,
        ingredients: lines,
      },
      onSubmit,
      onCancel: vi.fn(),
    });
    const sent = () => {
      rename();
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      return onSubmit.mock.calls.at(-1)![0];
    };
    const saved = () =>
      sent().ingredients!.map((i) => [i.name, i.section_name, i.sort_order]);
    return { saved, sent };
  }

  const groupNames = () =>
    screen
      .queryAllByRole("textbox", { name: "Group name" })
      .map((input) => (input as HTMLInputElement).value);

  const pierogi = () => [
    line("i1", "Salt", null, 0),
    line("i2", "Flour", "Dough", 1),
    line("i3", "Curd", "Filling", 2),
  ];

  const written = [
    "Before you start.",
    "## Dough",
    "1. Knead.",
    "## Filling",
    "1. Mash.",
  ].join("\n\n");

  it("shows each group over its lines and saves them as they were", () => {
    const { saved } = renderRecipe(pierogi());

    expect(groupNames()).toEqual(["Dough", "Filling"]);
    expect(saved()).toEqual([
      ["Salt", null, 0],
      ["Flour", "Dough", 1],
      ["Curd", "Filling", 2],
    ]);
  });

  it("moves a line to another group and numbers the lines in that order", () => {
    const { saved } = renderRecipe(pierogi());

    openOptions(0);
    fireEvent.change(screen.getByRole("combobox", { name: "Group" }), {
      target: { value: "1" },
    });

    expect(saved()).toEqual([
      ["Flour", "Dough", 0],
      ["Salt", "Filling", 1],
      ["Curd", "Filling", 2],
    ]);
  });

  it("keeps the text exactly when only something else changes", () => {
    const { sent } = renderRecipe(pierogi(), written);

    expect(sent().instructions).toBe(written);
  });

  it("offers the whole text with formatting, and the steps follow it", () => {
    const { sent } = renderRecipe(pierogi(), written);
    expect(
      screen.queryByRole("button", { name: "Bold" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Instructions as text" }),
    );
    const text = screen.getByRole("textbox", { name: "Instructions" });
    expect(text).toHaveValue(written);
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview" })).toBeInTheDocument();

    const changed = written.replace("Mash.", "Mash **well**.");
    fireEvent.change(text, { target: { value: changed } });

    expect(screen.getByDisplayValue("Mash **well**.")).toBeInTheDocument();
    expect(sent().instructions).toBe(changed);
  });

  it("renames a group's heading in the text along with the group", () => {
    const { sent } = renderRecipe(pierogi(), written);

    fireEvent.change(
      screen.getAllByRole("textbox", { name: "Group name" })[0],
      { target: { value: "Pastry" } },
    );

    expect(sent().instructions).toBe(written.replace("## Dough", "## Pastry"));
  });

  it("keeps a removed group's steps and its heading's text", () => {
    const { sent } = renderRecipe(pierogi(), written);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove group Dough, keep its ingredients",
      }),
    );

    expect(sent().instructions).toBe(written);
  });

  it("writes an edited step back into the one text", () => {
    const { sent } = renderRecipe(pierogi(), written);

    fireEvent.change(screen.getByDisplayValue("Mash."), {
      target: { value: "Mash well." },
    });

    expect(sent().instructions).toBe(written.replace("Mash.", "Mash well."));
  });

  it("renames a group for all its lines", () => {
    const { saved } = renderRecipe(pierogi());

    fireEvent.change(
      screen.getAllByRole("textbox", { name: "Group name" })[0],
      {
        target: { value: " Pastry " },
      },
    );

    expect(saved()[1]).toEqual(["Flour", "Pastry", 1]);
  });

  it("takes a heading away and keeps its lines", () => {
    const { saved } = renderRecipe(pierogi());

    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove group Dough, keep its ingredients",
      }),
    );

    expect(groupNames()).toEqual(["Filling"]);
    expect(saved()).toEqual([
      ["Salt", null, 0],
      ["Flour", null, 1],
      ["Curd", "Filling", 2],
    ]);
  });

  it("adds a line at the end of the group it was asked for", () => {
    renderRecipe(pierogi());

    fireEvent.click(
      screen.getByRole("button", { name: "Add ingredient to Dough" }),
    );

    expect(
      screen
        .getAllByRole("textbox", { name: "Ingredient name" })
        .map((input) => (input as HTMLInputElement).value),
    ).toEqual(["Salt", "Flour", "", "Curd"]);
  });

  it("offers the choice of group only once there are some", async () => {
    const user = userEvent.setup();
    renderRecipe([line("i1", "Salt", null, 0)]);
    openOptions();
    expect(screen.queryByRole("combobox", { name: "Group" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Add group" }));

    const name = screen.getByRole("textbox", { name: "Group name" });
    expect(name).toHaveFocus();
    await user.type(name, "Dough");
    expect(screen.getByRole("combobox", { name: "Group" })).toBeInTheDocument();
  });

  it("moves the untouched first line of a new recipe into the new group", () => {
    renderForm({ onSubmit: vi.fn(), onCancel: vi.fn() });

    fireEvent.click(screen.getByRole("button", { name: "Add group" }));

    expect(
      screen.getAllByRole("spinbutton", { name: "Quantity" }),
    ).toHaveLength(1);
  });
});
