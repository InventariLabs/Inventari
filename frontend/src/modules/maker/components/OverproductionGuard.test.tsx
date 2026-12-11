import { describe, expect, it } from "vitest";
import { runOverproductionBasis } from "./OverproductionGuard";
import { productionOrder } from "@/test/factories/maker";

/** A cut trimmed into two classes, 2 kg and 1 kg, beside 1 kg of another. */
const order = productionOrder({
  planned_qty: "4",
  output_uom_symbol: "kg",
  from_ingredients: {
    method: "WEIGHT",
    batches: "1",
    recipe_yield_qty: "4",
    put_in_qty: "4",
    ingredients: [
      { template_id: "shoulder", qty: "2", put_in_qty: "2" },
      { template_id: "shoulder", qty: "1", put_in_qty: "1", fills: "belly" },
      { template_id: "jowl", qty: "1", put_in_qty: "1" },
    ],
  },
});

const shoulder = {
  templateId: "shoulder",
  name: "Pork shoulder",
  unit: "kg",
  taken: 3,
  perStock: 1,
};

describe("what went into a run, after the closing states what was used", () => {
  it("moves by all of a product that filled two lines", () => {
    // Half of the 3 kg used: 1.5 kg less than the 4 kg that went in.
    const basis = runOverproductionBasis(order, {
      rows: [shoulder],
      values: { shoulder: "1.5" },
    });

    expect(Number(basis.put_in_qty)).toBe(2.5);
  });
});
