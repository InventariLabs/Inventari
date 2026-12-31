import { roundHalfUp } from "@/module-sdk";
import { effectsOf } from "@/modules/maker/lib/lineEffects";
import type {
  PlannedDraw,
  ProductionOrder,
  ProductionOrderLine,
} from "@/modules/maker/types/maker";

/** One ingredient of a run, taken or still to be taken. */
export interface Row {
  key: string;
  name: string | null;
  id: string;
  qty: string;
  unit: string;
  /** The layer-average rate per unit: "UNIT COST" in both states. */
  unitCost: string | null;
  /** The line's share of the run: "LINE COST" in both states. */
  lineCost: string | null;
  costSource: string | null;
  locationId?: string | null;
  locationName?: string | null;
  /** Draft only: the shelves the run would draw this row from, in draw order,
   * as completion plans it. */
  plannedDraws?: PlannedDraw[];
  /** A closed run recorded after the fact: what the records did not hold. */
  shortfall?: string | null;
  /** The planned standard quantity when the run closed, at the estimate's rate. */
  estimatedQty?: string | null;
  estimatedUnitCost?: string | null;
  /** What the difference between the estimate and the actual came from: the
   * price per unit, or more or less material than the output needed. */
  priceEffect?: number | null;
  qtyEffect?: number | null;
}

export function fromLine(line: ProductionOrderLine): Row {
  // An ingredient left out of a run from ingredients cost nothing and has no
  // rate or source.
  const nothingTaken = Number(line.consumed_qty) === 0;
  const priced = line.unit_cost_snapshot !== null;
  return {
    key: line.id,
    name: line.child_template_name ?? null,
    id: line.child_template_id,
    qty: line.consumed_qty,
    unit: line.unit,
    unitCost: line.unit_cost_snapshot,
    lineCost:
      priced || nothingTaken
        ? String(
            // Decimals on the wire, whose product can land on half a grosz:
            // 67.5 g at 0.018 is 1.215, which the server rounds to 1.22, while
            // the floats give 1.2149999…, printed as 1.21.
            roundHalfUp(
              Number(line.unit_cost_snapshot ?? 0) * Number(line.consumed_qty),
            ),
          )
        : null,
    costSource: nothingTaken && !priced ? null : line.cost_source,
    locationId: line.source_location_id,
    locationName: line.source_location_name,
    shortfall: line.shortfall_qty,
    estimatedQty: line.estimated_qty,
    estimatedUnitCost: line.estimated_unit_cost_snapshot,
    ...effectsOf(line),
  };
}

/**
 * The part of a closed run's total that no ingredient line carries, or null
 * when the lines add up to it. A run closed with its lines summed before
 * rounding can be a grosz off per line, which is not a cost.
 */
export function costBeyondLines(
  totalCost: string | null | undefined,
  rows: Row[],
): number | null {
  if (totalCost == null) return null;
  const listed = rows.reduce((sum, row) => sum + Number(row.lineCost ?? 0), 0);
  const rest = roundHalfUp(Number(totalCost) - listed);
  return rest > rows.length * 0.005 ? rest : null;
}

/**
 * The lines with no recorded cost, which the run's total leaves out: stock with
 * no price, or an ingredient not kept in stock. A draft has consumed nothing, so it has none.
 */
export function unpricedLinesOf(order: ProductionOrder) {
  if (order.status === "DRAFT") return [];
  return (order.lines ?? []).filter(
    (line) =>
      line.unit_cost_snapshot === null && Number(line.consumed_qty) !== 0,
  );
}

/**
 * The lines the formula's estimate left out. Judged by the estimate's own rate
 * (typed, supplier's or last purchase): an unpriced draw with a typed price is
 * still estimated, and a priced draw whose formula had no rate is not.
 */
export function estimatedUnpricedLinesOf(order: ProductionOrder) {
  if (order.status === "DRAFT") return [];
  return (order.lines ?? []).filter(
    (line) =>
      (line.estimated_unit_cost_snapshot === null ||
        line.estimated_unit_cost_snapshot === undefined) &&
      (line.estimated_qty === null ||
        line.estimated_qty === undefined ||
        Number(line.estimated_qty) !== 0),
  );
}
