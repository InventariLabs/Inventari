import type { ProductionOrderLine } from "@/modules/maker/types/maker";

/**
 * Split the difference between the estimate and the actual into the part
 * that came from a price and the part that came from a quantity.
 *
 * The identity is exact: estimated (rate × standard qty) + price effect +
 * quantity effect = actual (rate × consumed qty). A run that produced less
 * than it planned consumed its full planned ingredients, so the standard
 * quantity for what came out is lower and the extra material reads as a
 * quantity difference; one that produced more reads as a saving there.
 */
export function effectsOf(line: ProductionOrderLine): {
  priceEffect: number | null;
  qtyEffect: number | null;
} {
  const estimatedRate = line.estimated_unit_cost_snapshot;
  // With nothing taken there is no price to differ: the whole difference is
  // the quantity.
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
  // The ledger records the draw to three places, so a difference smaller
  // than half a place is the same amount written twice at different
  // precisions, not a variance. An untouched run whose standard is 2.3004
  // and draw 2.3000 is the same amount, not -0.01. Anything the ledger can
  // see keeps its own size: rounding 2.5 g to 0.003 kg first charged 0.5 g
  // too much and put a grosz of it on the run's cost gap.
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
