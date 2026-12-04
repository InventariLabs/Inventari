import { act, fireEvent, render, screen, waitFor } from "@/test/utils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RecipeIngredientForm } from "./RecipeIngredientForm";
import { recipeApi } from "@/modules/maker/api/recipes";
import { makerProductsApi } from "@/modules/maker/api/products";
import { bomLine } from "@/test/factories/maker";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/modules/maker/api/recipes", () => ({
  recipeApi: { addBomLine: vi.fn() },
}));

vi.mock("@/modules/maker/api/products", () => ({
  makerProductsApi: { search: vi.fn(), create: vi.fn() },
}));

const units = vi.hoisted(() => [
  { id: "kg", symbol: "kg", name: "Kilogram", category_id: "w", factor: 1000 },
  { id: "pcs", symbol: "pcs", name: "Piece", category_id: "c", factor: 1 },
]);
vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => ({ data: units, isError: false }),
  useUoms: () => ({ data: [], isLoading: false }),
}));

// The unit picker next to the quantity, as two plain buttons.
vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: ({
    value,
    onChange,
  }: {
    value: string | null;
    onChange: (id: string) => void;
  }) => (
    <div data-testid="form-unit" data-value={value ?? ""}>
      <button type="button" onClick={() => onChange("kg")}>
        unit kg
      </button>
      <button type="button" onClick={() => onChange("pcs")}>
        unit pcs
      </button>
    </div>
  ),
}));

function product(name: string, uomId: string) {
  return {
    product_template_id: `tpl-${name}`,
    name,
    sku: null,
    barcode: null,
    brand: null,
    uom_id: uomId,
    uom_symbol: null,
    image_url: null,
    is_stub: false,
  };
}

async function typeIngredient(text: string) {
  fireEvent.change(screen.getByTestId("maker-composition-child-search-input"), {
    target: { value: text },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
}

describe("RecipeIngredientForm — a product created from the line", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    vi.mocked(makerProductsApi.search).mockResolvedValue([]);
    vi.mocked(makerProductsApi.create).mockImplementation(async (name, uom) =>
      product(name, uom),
    );
    vi.mocked(recipeApi.addBomLine).mockResolvedValue(bomLine());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is kept in the unit picked on the line, not the previous line's", async () => {
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);

    fireEvent.click(screen.getByText("unit kg"));
    await typeIngredient("Malt");
    fireEvent.click(
      await screen.findByTestId("maker-composition-child-search-create"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("maker-composition-add-line")).toBeEnabled(),
    );
    fireEvent.click(screen.getByTestId("maker-composition-add-line"));
    await screen.findByTestId("maker-composition-child-search-input");

    fireEvent.click(screen.getByText("unit pcs"));
    await typeIngredient("Jute string");
    // One unit picker, the one beside the quantity.
    expect(
      screen.queryByTestId("maker-composition-child-search-uom"),
    ).not.toBeInTheDocument();
    fireEvent.click(
      await screen.findByTestId("maker-composition-child-search-create"),
    );

    await waitFor(() =>
      expect(makerProductsApi.create).toHaveBeenLastCalledWith(
        "Jute string",
        "pcs",
      ),
    );
    await waitFor(() =>
      expect(screen.getByTestId("form-unit")).toHaveAttribute(
        "data-value",
        "pcs",
      ),
    );
  });

  it("waits for a unit and says where to pick it", async () => {
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);

    await typeIngredient("Jute string");

    expect(
      await screen.findByTestId("maker-composition-child-search-create"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("maker-composition-child-search-uom-required"),
    ).toHaveTextContent("Pick the unit next to the quantity first.");
  });
});
