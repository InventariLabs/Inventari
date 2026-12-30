import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { signInWith, signOut } from "@/test/auth";
import RecipeIngredientsSection, {
  type IngredientDraft,
} from "./RecipeIngredientsSection";

// The "always at home" toggle on each row is `recipes:write`; these tests
// exercise the rows as a writer.
beforeEach(() => signInWith(["recipes:read", "recipes:write"]));
afterEach(() => {
  signOut();
  stockUnitsRead.failed = false;
  stockUnitsRead.refetch.mockClear();
});

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useFlatUoms: () => ({ data: [] }),
  useUoms: () => ({ data: [], isLoading: false }),
  isCountedUom: () => false,
}));

// The section asks the catalogue which stock unit each linked ingredient
// keeps; these tests are about the row layout, not about the catalogue.
const stockUnitsRead = vi.hoisted(() => ({
  failed: false,
  refetch: vi.fn(),
}));
vi.mock("@/modules/recipes/hooks/useIngredientStockUnits", () => ({
  useIngredientStockUnits: () => ({
    stockUnits: {},
    isError: stockUnitsRead.failed,
    refetch: stockUnitsRead.refetch,
  }),
}));

vi.mock("@/modules/recipes/hooks/useUnitConversions", () => ({
  useUnitConversions: () => ({ data: [] }),
}));

vi.mock("@/modules/recipes/hooks/useMealPlans", () => ({
  useShoppingExclusions: () => ({ data: [], isLoading: false }),
  useCreateShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("./IngredientTemplateCombobox", () => ({
  default: (props: {
    query: string;
    onChange: (templateId: string | null, name: string) => void;
    onQueryChange: (v: string) => void;
    onBlur: () => void;
    error?: boolean;
    className?: string;
  }) => (
    <>
      <input
        aria-label="ingredient name"
        value={props.query}
        onChange={(e) => props.onQueryChange(e.target.value)}
        onBlur={props.onBlur}
      />
      <button
        type="button"
        aria-label="pick suggestion"
        onClick={() => props.onChange("tpl-9", "Wheat flour type 550")}
      >
        suggestion
      </button>
    </>
  ),
}));

vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: (props: {
    value: string | null;
    onChange: (id: string) => void;
  }) => (
    <button
      type="button"
      aria-label="unit select"
      onClick={() => props.onChange("u1")}
    >
      unit
    </button>
  ),
}));

const draft = (overrides: Partial<IngredientDraft> = {}): IngredientDraft => ({
  _key: 0,
  name: "Tomato",
  template_id: null,
  quantity: "2",
  uom_id: null,
  uom_symbol: null,
  is_optional: false,
  is_spice: false,
  picking_skip: false,
  sort_order: 0,
  calories_kcal_per_100g: "",
  price: "",
  price_uom_id: null,
  allergens: [],
  ...overrides,
});

const renderSection = (
  ingredients: IngredientDraft[],
  onUpdate: (...args: unknown[]) => void = vi.fn(),
) =>
  render(
    <RecipeIngredientsSection
      // No groups and no steps: every line is in the one list.
      rows={[{ chunk: null, group: null, lists: [null] }]}
      steps={{
        numbers: new Map(),
        onEdit: vi.fn(),
        onRemove: vi.fn(),
        onAdd: vi.fn(),
      }}
      onMove={vi.fn()}
      ingredients={ingredients}
      errors={{}}
      onUpdate={onUpdate as never}
      onRemove={vi.fn()}
      onAdd={vi.fn()}
      sections={[]}
      onAddSection={vi.fn()}
      onRenameSection={vi.fn()}
      onRemoveSection={vi.fn()}
      onNameBlur={vi.fn()}
    />,
  );

describe("RecipeIngredientsSection — simple by default, advanced on demand", () => {
  it("default row shows only name, quantity, unit and remove — no advanced fields", () => {
    renderSection([draft()]);
    expect(screen.getByLabelText("ingredient name")).toBeInTheDocument();
    expect(screen.getByLabelText("unit select")).toBeInTheDocument();
    expect(screen.getByLabelText("Remove Tomato")).toBeInTheDocument();
    // Advanced fields hidden until "More options"
    expect(screen.queryByText(/optional/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/kcal\/100g/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^price/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/always at home/i)).not.toBeInTheDocument();
  });

  it("reveals optional, kcal, price and always-at-home behind More options", () => {
    renderSection([draft()]);
    fireEvent.click(screen.getByRole("button", { name: /more options/i }));
    expect(screen.getByText(/optional/i)).toBeInTheDocument();
    expect(screen.getByText(/kcal\/100g/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Price")).toBeInTheDocument();
    expect(screen.getByText(/always at home/i)).toBeInTheDocument();
  });

  it("reads a stored price per the line's unit when it names none of its own", () => {
    renderSection([draft({ uom_symbol: "kg", price: "4" })]);
    fireEvent.click(screen.getByRole("button", { name: /more options/i }));
    expect(screen.getByText("PLN 4.00 / kg")).toBeInTheDocument();
  });
});

describe("RecipeIngredientsSection — linking names the ingredient", () => {
  it("takes the product's name when a suggestion is picked", () => {
    // The typed fragment does not survive the link: nutrition lookups, the
    // shopping list and the shortage modal all read the one name the product has.
    const onUpdate = vi.fn();
    renderSection([draft({ name: "Wheat fl" })], onUpdate);

    fireEvent.click(screen.getByRole("button", { name: "pick suggestion" }));

    expect(onUpdate).toHaveBeenCalledWith(0, "template_id", "tpl-9");
    expect(onUpdate).toHaveBeenCalledWith(0, "name", "Wheat flour type 550");
  });
});

describe("RecipeIngredientsSection — the stock units did not load", () => {
  it("says so and offers a retry instead of the free picker alone", () => {
    // Without the stock units every row offers all units and the refusal
    // comes at save; an empty map must not read as "nothing to restrict".
    stockUnitsRead.failed = true;
    renderSection([draft({ template_id: "tpl-1" })]);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(stockUnitsRead.refetch).toHaveBeenCalledTimes(1);
  });
});
