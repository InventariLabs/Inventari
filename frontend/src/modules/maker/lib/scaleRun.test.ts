import { describe, expect, it } from "vitest";
import {
  baseLines,
  onStep,
  scaleFactor,
  scaledQty,
} from "@/modules/maker/lib/scaleRun";
import type { EstimateIngredient } from "@/modules/maker/types/maker";

const KG = "kg-id";
const G = "g-id";

function line(
  id: string,
  batchQty: string,
  unit: "kg" | "g",
  extra: Partial<EstimateIngredient> = {},
): EstimateIngredient {
  const own = unit === "kg" ? KG : G;
  return {
    template_id: id,
    name: id,
    batch_qty: batchQty,
    uom_id: own,
    uom_symbol: unit,
    unit_options: [
      { id: KG, symbol: "kg", factor: unit === "kg" ? "1" : "1000" },
      { id: G, symbol: "g", factor: unit === "kg" ? "0.001" : "1" },
    ],
    grams_per_unit: unit === "kg" ? "1000" : "1",
    qty_step: unit === "kg" ? "0.001" : "1",
    group_name: null,
    ...extra,
  };
}

const bacon = [
  line("belly", "1", "kg"),
  line("salt", "18", "g"),
  line("sugar", "5", "g"),
];

describe("a run sized by what goes in", () => {
  it("counts a recipe without classes from its heaviest ingredient", () => {
    expect(baseLines(bacon).map((each) => each.template_id)).toEqual(["belly"]);
  });

  it("scales every other line from the meat on the scale", () => {
    const factor = scaleFactor(bacon, { belly: { qty: "4.7" } });

    expect(factor).toBeCloseTo(4.7);
    // 18 g x 4.7 = 84.6 g: salt kept to whole grams takes 85.
    expect(scaledQty(bacon[1], factor, G)).toBe("85");
    expect(scaledQty(bacon[2], factor, G)).toBe("24");
  });

  it("writes a followed amount to three figures, as a cook weighs it", () => {
    // 3 g x 3.778 = 11.334 g of pepper kept in grams to the milligram.
    const pepper = line("pepper", "3", "g", { qty_step: "0.001" });
    expect(scaledQty(pepper, 3.778, G)).toBe("11.4");
    // 1 kg x 1.23456: ten grams on a kilogram of meat.
    expect(scaledQty(bacon[0], 1.23456, KG)).toBe("1.24");
    // Never finer than the line's own step: salt in whole grams.
    expect(scaledQty(bacon[1], 0.5, G)).toBe("9");
  });

  it("reads the meat typed in another unit", () => {
    const factor = scaleFactor(bacon, { belly: { qty: "300", uomId: G } });

    expect(factor).toBeCloseTo(0.3);
    expect(scaledQty(bacon[1], factor, G)).toBe("6");
  });

  it("writes a scaled line in the unit the person picked for it", () => {
    expect(scaledQty(bacon[1], 4.7, KG)).toBe("0.085");
  });

  it("stays at one batch until the meat is typed", () => {
    expect(scaleFactor(bacon, { salt: { qty: "30" } })).toBe(1);
    expect(scaleFactor(bacon, { belly: { qty: "" } })).toBe(1);
  });

  it("counts a recipe with classes from the classes' total weight", () => {
    const sausage = [
      line("class-one", "0.6", "kg", { group_name: "Class I" }),
      line("class-two", "0.3", "kg", { group_name: "Class II" }),
      line("class-three", "0.1", "kg", { group_name: "Class III" }),
      line("salt", "18", "g"),
    ];

    const factor = scaleFactor(sausage, {
      "class-one": { qty: "2" },
      "class-two": { qty: "1" },
    });

    // 3 kg typed where those two classes start at 0.9 kg.
    expect(factor).toBeCloseTo(3 / 0.9);
    expect(scaledQty(sausage[2], factor, KG)).toBe("0.334");
    expect(scaledQty(sausage[3], factor, G)).toBe("60");
  });

  it("starts from an earlier batch when one is given", () => {
    const reference = { belly: { qty: 2 }, salt: { qty: 40 } };
    const factor = scaleFactor(bacon, { belly: { qty: "3" } }, reference);

    expect(factor).toBeCloseTo(1.5);
    expect(scaledQty(bacon[1], factor, G, reference)).toBe("60");
    // A line the batch did not say starts at the recipe's.
    expect(scaledQty(bacon[2], factor, G, reference)).toBe("8");
  });

  it("reads an earlier batch written in another unit of the line", () => {
    const reference = {
      belly: { qty: 2000, uomId: G },
      salt: { qty: 0.04, uomSymbol: "kg" },
    };
    const factor = scaleFactor(bacon, { belly: { qty: "3" } }, reference);

    expect(factor).toBeCloseTo(1.5);
    expect(scaledQty(bacon[1], factor, G, reference)).toBe("60");
  });

  it("starts at the recipe where the batch's unit says nothing of the line", () => {
    const reference = { salt: { qty: 3, uomSymbol: "pcs" } };

    expect(scaledQty(bacon[1], 1, G, reference)).toBe("18");
  });

  it("rounds whole things up to a whole thing", () => {
    expect(onStep(9.4, "1")).toBe(10);
    expect(onStep(2.82, "0.001")).toBe(2.82);
    expect(onStep(0.12345678, null)).toBe(0.123457);
  });
});
