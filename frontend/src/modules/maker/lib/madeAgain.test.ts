import { describe, expect, it } from "vitest";
import { referenceOf } from "@/modules/maker/lib/madeAgain";
import { productionOrder, productionOrderLine } from "@/test/factories/maker";

describe("a run made again like an earlier batch", () => {
  it("starts from what went in, a class keyed by the line it filled", () => {
    const order = productionOrder({
      status: "COMPLETED",
      from_ingredients: {
        method: "WEIGHT",
        batches: "4",
        recipe_yield_qty: "0.76",
        ingredients: [
          {
            template_id: "neck",
            name: "Pork neck",
            qty: "2.4",
            uom_id: "kg",
            fills: "shoulder",
            group_name: "Class I",
          },
          { template_id: "salt", name: "Salt", qty: "72", uom_id: "g" },
        ],
      },
    });

    expect(referenceOf(order)).toEqual({
      shoulder: {
        qty: 2.4,
        uomId: "kg",
        product: { id: "neck", name: "Pork neck" },
      },
      salt: { qty: 72, uomId: "g" },
    });
  });

  it("starts a run sized by its output from what each line took", () => {
    const order = productionOrder({
      status: "COMPLETED",
      lines: [
        productionOrderLine({
          child_template_id: "belly",
          consumed_qty: "1.5",
          unit: "kg",
        }),
        productionOrderLine({
          id: "line-2",
          child_template_id: "belly",
          consumed_qty: "0.5",
          unit: "kg",
        }),
      ],
    });

    expect(referenceOf(order)).toEqual({
      belly: { qty: 2, uomSymbol: "kg" },
    });
  });
});
