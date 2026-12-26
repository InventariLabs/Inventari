import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  renderHook,
} from "@/test/utils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RecipeIngredientForm } from "./RecipeIngredientForm";
import { recipeApi } from "@/modules/maker/api/recipes";
import { makerProductsApi } from "@/modules/maker/api/products";
import { bomLine } from "@/test/factories/maker";
import { mockResizableViewport } from "@/test/viewport";
import { useRecordOnPhone } from "@/hooks/useRecordOnPhone";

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

  it("is created in the unit picked where it is added", async () => {
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);

    await typeIngredient("Malt");
    // The unit is asked beside the button that creates the product, and none
    // is chosen for the reader.
    const unit = screen.getByTestId("maker-composition-child-search-uom");
    expect(unit).toHaveValue("");
    expect(
      await screen.findByTestId("maker-composition-child-search-create"),
    ).toBeDisabled();
    fireEvent.change(unit, { target: { value: "kg" } });
    fireEvent.click(
      await screen.findByTestId("maker-composition-child-search-create"),
    );
    await waitFor(() =>
      expect(makerProductsApi.create).toHaveBeenLastCalledWith("Malt", "kg"),
    );
    await screen.findByTestId("maker-composition-child-selected");
    fireEvent.click(screen.getByRole("button", { name: "unit kg" }));
    await waitFor(() =>
      expect(screen.getByTestId("maker-composition-add-line")).toBeEnabled(),
    );
    fireEvent.click(screen.getByTestId("maker-composition-add-line"));
    await screen.findByTestId("maker-composition-child-search-input");

    await typeIngredient("Jute string");
    fireEvent.change(screen.getByTestId("maker-composition-child-search-uom"), {
      target: { value: "pcs" },
    });
    fireEvent.click(
      await screen.findByTestId("maker-composition-child-search-create"),
    );

    await waitFor(() =>
      expect(makerProductsApi.create).toHaveBeenLastCalledWith(
        "Jute string",
        "pcs",
      ),
    );
    // The line's unit is still the person's to choose.
    await screen.findByTestId("maker-composition-child-selected");
    expect(screen.getByTestId("form-unit")).toHaveAttribute("data-value", "");
  });
});

describe("RecipeIngredientForm — a name typed into the search", () => {
  it("holds the screen's shape before anything is picked", () => {
    const resize = mockResizableViewport();
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);
    const layout = renderHook(() => useRecordOnPhone());

    fireEvent.change(
      screen.getByTestId("maker-composition-child-search-input"),
      { target: { value: "saf" } },
    );
    resize(true);

    expect(layout.result.current).toBe(false);
  });
});
