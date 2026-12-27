import type { ProductionOrderLine } from "@/modules/maker/types/maker";

/**
 * Split the difference between the estimate and the actual into a price part
 * and a quantity part. The identity is exact: estimated (rate × planned
 * standard qty) + price effect + quantity effect = actual (rate × consumed
 * qty).
 */
export function effectsOf(line: ProductionOrderLine): {
  priceEffect: number | null;
  qtyEffect: number | null;
} {
  const estimatedRate = line.estimated_unit_cost_snapshot;
  // With nothing taken there is no price to differ: the whole difference is the
  // quantity.
  const actualRate =
    Number(line.consumed_qty) === 0 ? estimatedRate : line.unit_cost_snapshot;
  if (actualRate === null || actualRate === undefined) {
    return { priceEffect: null, qtyEffect: null };
  }
  if (estimatedRate === null || estimatedRate === undefined) {
    return { priceEffect: null, qtyEffect: null };
  }
  const consumed = Number(line.consumed_qty);
  const standardQty =
    line.estimated_qty === null || line.estimated_qty === undefined
      ? null
      : Number(line.estimated_qty);
  // The ledger records the draw to three places, so a difference under half a
  // place (a standard of 2.3004 against a draw of 2.3000) is the same amount,
  // not a variance. A larger one is not rounded: 2.5 g as 0.003 kg would charge
  // 0.5 g too much.
  const quantityDifference =
    standardQty === null
      ? null
      : Math.abs(consumed - standardQty) < 0.0005
        ? 0
        : consumed - standardQty;
  return {
    priceEffect: (Number(actualRate) - Number(estimatedRate)) * consumed,
    qtyEffect:
      quantityDifference === null
        ? null
        : quantityDifference * Number(estimatedRate),
  };
}
