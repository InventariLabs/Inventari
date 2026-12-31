// @vitest-environment node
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

  it("reads nothing back from a run sized by its output", () => {
    // Bread sized by its output, 4 kg, whose starter (200 g a kilo) was
    // made fresh from flour: the starter is its flour among the rows, summed
    // with the flour of the bread's own line.
    const order = productionOrder({
      status: "COMPLETED",
      planned_qty: "4.000",
      from_ingredients: null,
      lines: [
        productionOrderLine({
          child_template_id: "flour",
          consumed_qty: "0.4",
          unit: "kg",
        }),
        productionOrderLine({
          id: "line-2",
          child_template_id: "flour",
          consumed_qty: "2.4",
          unit: "kg",
        }),
        productionOrderLine({
          id: "line-3",
          child_template_id: "salt",
          consumed_qty: "0.048",
          unit: "kg",
        }),
      ],
    });

    expect(referenceOf(order)).toBeUndefined();
  });
});
