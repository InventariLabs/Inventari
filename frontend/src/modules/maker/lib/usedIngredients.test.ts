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
import type {
  IngredientBatchPlan,
  ProductionOrder,
} from "@/modules/maker/types/maker";

const plans = [
  {
    template_id: "tomatoes",
    template_name: "Tomatoes",
    uom_symbol: "kg",
    needed: "5.0000",
    plan: [{ lot_id: "t-1", lot_name: "T-1", quantity: "5" }],
    batches: [{ lot_id: "t-1", lot_name: "T-1", available: "10" }],
  },
  {
    template_id: "salt",
    template_name: "Salt",
    uom_symbol: "kg",
    needed: "0.1000",
    plan: [],
    batches: [],
  },
] as unknown as IngredientBatchPlan[];

describe("what each ingredient really used", () => {
  const rows = rowsFromPlans(plans);

  it("starts every ingredient at what the run takes", () => {
    expect(rows).toEqual([
      { templateId: "tomatoes", name: "Tomatoes", unit: "kg", taken: 5 },
      { templateId: "salt", name: "Salt", unit: "kg", taken: 0.1 },
    ]);
  });

  it("sends only what differs, at four places", () => {
    const values = { tomatoes: "6", salt: "0.10000" };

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
      {
        child_template_id: "flour",
        child_template_name: "Flour",
        unit: "kg",
        consumed_qty: "2",
      },
      {
        child_template_id: "flour",
        child_template_name: "Flour",
        unit: "kg",
        consumed_qty: "0.5",
      },
    ] as unknown as ProductionOrder["lines"];

    expect(rowsFromLines(lines)).toEqual([
      { templateId: "flour", name: "Flour", unit: "kg", taken: 2.5 },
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
