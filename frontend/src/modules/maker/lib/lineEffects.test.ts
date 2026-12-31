// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ProductionOrderLine } from "@/modules/maker/types/maker";
import { effectsOf } from "./lineEffects";

function line(over: Partial<ProductionOrderLine> = {}): ProductionOrderLine {
  return {
    id: "line-cinnamon",
    production_order_id: "ord-1",
    child_template_id: "tpl-cinnamon",
    child_template_name: "Cinnamon",
    consumed_qty: "0.0525",
    unit: "kg",
    unit_cost_snapshot: "22.80",
    cost_source: "fifo",
    estimated_qty: "0.0500",
    estimated_unit_cost_snapshot: "22.80",
    ...over,
  } as ProductionOrderLine;
}

describe("the price and quantity effects of a run's line", () => {
  it("charges a few grams of difference exactly, not rounded to the ledger's places", () => {
    // 2.5 g over the plan at 22.80 is 5.7 grosz. Rounding the difference to
    // 0.003 kg first charged 6.8 grosz, and the row read +0.07 beside a cost
    // that is 0.06 over its estimate.
    const effects = effectsOf(line());
    expect(effects.priceEffect).toBeCloseTo(0, 10);
    expect(effects.qtyEffect).toBeCloseTo(0.057, 10);
  });

  it("leaves a difference below the ledger's precision at zero", () => {
    // The standard is 2.3004 kg and the draw 2.3000: the ledger keeps three
    // places, so the same amount written twice is no variance to charge.
    const effects = effectsOf(
      line({
        consumed_qty: "2.3000",
        unit_cost_snapshot: "30",
        estimated_qty: "2.3004",
        estimated_unit_cost_snapshot: "30",
      }),
    );
    expect(effects.qtyEffect).toBeCloseTo(0, 12);
  });

  it("keeps the estimate plus both effects equal to the actual cost", () => {
    const effects = effectsOf(
      line({ consumed_qty: "0.0475", unit_cost_snapshot: "26.50" }),
    );
    const estimate = 22.8 * 0.05;
    const actual = 26.5 * 0.0475;
    expect(
      estimate + (effects.priceEffect ?? 0) + (effects.qtyEffect ?? 0),
    ).toBeCloseTo(actual, 10);
  });
});
