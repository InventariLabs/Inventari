import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MissingIngredients } from "./MissingIngredients";
import type { MakerRecipe } from "@/modules/maker/types/maker";

const mocks = vi.hoisted(() => ({
  link: vi.fn(),
  add: vi.fn(),
}));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useAddBomLineToRecipe: () => ({ mutate: mocks.add, isPending: false }),
  useLinkMissingIngredient: () => ({ mutate: mocks.link, isPending: false }),
  useRemoveMissingIngredient: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => ({
    data: [{ id: "uom-g", symbol: "g" }],
    isError: false,
  }),
}));
vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: ({ value }: { value: string | null }) => (
    <span data-testid="picked-unit">{value}</span>
  ),
}));
vi.mock("@/modules/maker/components/ProductSearchInput", () => ({
  ProductSearchInput: ({ onSelect }: { onSelect: (p: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onSelect({ product_template_id: "tpl-walnuts", name: "Walnut Halves" })
      }
    >
      pick walnuts
    </button>
  ),
}));

const recipe = {
  id: "recipe-1",
  output_template_id: "tpl-cake",
  missing_ingredients: [
    {
      id: "missing-1",
      name: "walnuts",
      quantity: "100.000",
      uom_id: "uom-g",
      unit: "g",
    },
  ],
} as unknown as MakerRecipe;

describe("MissingIngredients", () => {
  it("links one to a product with the amount and unit it was written in", () => {
    render(<MissingIngredients recipe={recipe} canManage />);

    fireEvent.click(screen.getByTestId("maker-missing-link"));
    fireEvent.click(screen.getByText("pick walnuts"));
    expect(screen.getByTestId("maker-link-qty-input")).toHaveValue("100");
    expect(screen.getByTestId("picked-unit")).toHaveTextContent("uom-g");
    fireEvent.click(screen.getByTestId("maker-link-add-line"));

    expect(mocks.link).toHaveBeenCalledWith(
      {
        recipeId: "recipe-1",
        missingId: "missing-1",
        data: expect.objectContaining({
          child_template_id: "tpl-walnuts",
          qty_per_batch: "100",
          uom_id: "uom-g",
          unit: "g",
        }),
      },
      expect.anything(),
    );
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it("only names them to a reader who cannot change the recipe", () => {
    render(<MissingIngredients recipe={recipe} canManage={false} />);

    expect(screen.getByText("walnuts")).toBeInTheDocument();
    expect(screen.queryByTestId("maker-missing-link")).not.toBeInTheDocument();
  });
});
