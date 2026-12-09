import { describe, it, expect } from "vitest";
import { computeFieldDefinitions } from "./computeFieldDefinitions";

const baseContext = {
  selectedCategory: undefined,
  selectedStorage: undefined,
} as const;

const quantityLabel = (uomCategoryName: string | null) =>
  computeFieldDefinitions({ ...baseContext, uomCategoryName }).find(
    (f) => f.key === "quantity",
  )?.label;

/**
 * The stock amount is the stock amount whatever it is counted in, and keeps
 * the product's own word for it. The picker beside the field already names
 * the kilogram or litre, so repeating it in the label only makes the field
 * look like the weight of one piece — the figure the add form asks for under
 * its own name.
 */
describe("computeFieldDefinitions — the stock amount is a quantity", () => {
  it.each(["Weight", "Volume", "Unit", "Pack"])(
    "keeps the quantity's own label for a unit of the %s category",
    (category) => {
      expect(quantityLabel(category)).toBe("itemQuantity");
    },
  );

  it("keeps the quantity's own label where no unit is chosen yet", () => {
    expect(quantityLabel(null)).toBe("itemQuantity");
  });
});
