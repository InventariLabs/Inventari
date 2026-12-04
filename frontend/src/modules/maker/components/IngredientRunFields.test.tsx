import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { IngredientRunFields } from "./IngredientRunFields";
import type {
  IngredientRunForm,
  StatedRow,
} from "@/modules/maker/hooks/useIngredientRun";

vi.mock("@/modules/maker/components/ProductSearchInput", () => ({
  ProductSearchInput: () => null,
}));

function classLine(
  id: string,
  group: string,
  name: string,
  qty: string,
): StatedRow {
  return {
    line: {
      template_id: id,
      name,
      batch_qty: qty,
      uom_id: "kg",
      uom_symbol: "kg",
      group_name: group,
    },
    qty,
    uomId: "kg",
    product: null,
    edited: false,
    isBase: true,
  };
}

const run: IngredientRunForm = {
  error: null,
  retry: vi.fn(),
  isEmptyRecipe: false,
  recipeId: "r-1",
  rows: [
    classLine("t-1", "Class I", "Pork belly", "1.27"),
    classLine("t-2", "Class II", "Pork jowl", "0.53"),
  ],
  method: "LIMITING",
  planned: "0.77",
  input: null,
  isTouched: true,
  setMethod: vi.fn(),
  setQty: vi.fn(),
  setUnit: vi.fn(),
  setProduct: vi.fn(),
  follow: vi.fn(),
  isComplete: true,
  estimateError: null,
  estimate: {
    recipe_id: "r-1",
    method: "LIMITING",
    batch_yield_qty: "0.77",
    output_uom_symbol: "kg",
    class_split: [
      {
        group_name: "Class I",
        product_name: "Pork belly",
        recipe_percent: "60",
        percent: "63.5",
      },
      {
        group_name: "Class II",
        product_name: "Pork jowl",
        recipe_percent: "40",
        percent: "36.5",
      },
    ],
  },
};

describe("a run counted from its meat classes", () => {
  it("reads each class's share beside the BOM's, as a hint", () => {
    render(<IngredientRunFields run={run} />);

    const split = screen.getByTestId("maker-class-split");
    expect(split).toHaveTextContent("Split of the classes");
    expect(split).toHaveTextContent(/Class I\s*63\.5% \(60%\)/);
    expect(split).toHaveTextContent(/Class II\s*36\.5% \(40%\)/);
  });
});
