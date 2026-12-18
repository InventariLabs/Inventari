import { describe, expect, it } from "vitest";
import { withUsedAmounts } from "@/modules/maker/lib/batchChoice";
import {
  rowsFromLines,
  rowsFromPlans,
  usedAmounts,
  usedDifferences,
  usedInvalid,
  usedPayload,
} from "@/modules/maker/lib/usedIngredients";
import {
  ingredientBatchPlan,
  productionOrderLine,
} from "@/test/factories/maker";

const plans = [
  ingredientBatchPlan({
    template_id: "tomatoes",
    template_name: "Tomatoes",
    needed: "5.0000",
    plan: [{ lot_id: "t-1", lot_name: "T-1", quantity: "5" }],
    batches: [{ lot_id: "t-1", lot_name: "T-1", available: "10" }],
  }),
  ingredientBatchPlan({
    template_id: "salt",
    template_name: "Salt",
    needed: "0.1000",
  }),
];

describe("what each ingredient really used", () => {
  const rows = rowsFromPlans(plans);

  it("starts every ingredient at what the run takes", () => {
    expect(rows).toEqual([
      {
        templateId: "tomatoes",
        name: "Tomatoes",
        unit: "kg",
        taken: 5,
        perStock: 1,
      },
      {
        templateId: "salt",
        name: "Salt",
        unit: "g",
        taken: 100,
        perStock: 1000,
      },
    ]);
  });

  it("reads a small amount in grams and sends it in the stock unit", () => {
    const salt = rowsFromPlans([
      ingredientBatchPlan({ template_id: "salt", needed: "0.023438" }),
    ]);
    expect(salt[0]).toMatchObject({ unit: "g", taken: 23.4 });

    // The figure as shown is what the run takes: nothing differs.
    expect(usedDifferences(salt, { salt: "23.4" })).toEqual([]);
    expect(usedPayload(salt, { salt: "25" })).toEqual([
      { template_id: "salt", qty: "0.0250" },
    ]);
    expect(usedAmounts(salt, { salt: "25" })).toEqual({ salt: 0.025 });
  });

  it("reads what a started run took in grams too", () => {
    const lines = ["0.05", "0.022"].map((consumed_qty) =>
      productionOrderLine({ child_template_id: "salt", consumed_qty }),
    );

    expect(rowsFromLines(lines)[0]).toMatchObject({ unit: "g", taken: 72 });
  });

  it("sends only what differs, at four places", () => {
    const values = { tomatoes: "6", salt: "100.0" };

    expect(usedDifferences(rows, values).map((d) => d.row.name)).toEqual([
      "Tomatoes",
    ]);
    expect(usedPayload(rows, values)).toEqual([
      { template_id: "tomatoes", qty: "6.0000" },
    ]);
    expect(usedAmounts(rows, values)).toEqual({ tomatoes: 6 });
  });

  it("takes 0 as a quantity and a blank or negative field as none", () => {
    expect(usedPayload(rows, { salt: "0" })).toEqual([
      { template_id: "salt", qty: "0.0000" },
    ]);
    expect(usedInvalid(rows, { salt: "" })).toBe(true);
    expect(usedInvalid(rows, { salt: "-1" })).toBe(true);
    expect(usedInvalid(rows, {})).toBe(false);
  });

  it("adds a started run's lines up per ingredient", () => {
    const lines = [
      productionOrderLine({
        child_template_id: "flour",
        child_template_name: "Flour",
        consumed_qty: "2",
      }),
      productionOrderLine({
        child_template_id: "flour",
        child_template_name: "Flour",
        consumed_qty: "0.5",
      }),
    ];

    expect(rowsFromLines(lines)).toEqual([
      {
        templateId: "flour",
        name: "Flour",
        unit: "kg",
        taken: 2.5,
        perStock: 1,
      },
    ]);
  });
});

describe("the batches chosen add up to what was used", () => {
  const choice = {
    plans,
    choices: {} as Record<string, string>,
    short: new Set<string>(),
    payload: [],
  };

  it("drops the default draw of a changed ingredient", () => {
    const adjusted = withUsedAmounts(choice, { tomatoes: 6 });

    expect(adjusted.plans[0].needed).toBe("6.0000");
    expect(adjusted.payload).toEqual([]);
  });

  it("gives a chosen batch the amount used, and calls it short past its stock", () => {
    const chosen = { ...choice, choices: { tomatoes: "t-1" } };

    expect(withUsedAmounts(chosen, { tomatoes: 6 }).payload).toEqual([
      { template_id: "tomatoes", lot_id: "t-1", quantity: "6.0000" },
    ]);
    expect(
      withUsedAmounts(chosen, { tomatoes: 11 }).short.has("tomatoes"),
    ).toBe(true);
  });

  it("leaves an unchanged choice as it was", () => {
    expect(withUsedAmounts(choice, {})).toBe(choice);
  });
});
