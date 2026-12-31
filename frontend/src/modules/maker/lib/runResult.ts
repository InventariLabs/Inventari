import {
  estimatedUnpricedLinesOf,
  unpricedLinesOf,
} from "@/modules/maker/lib/runLines";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** The weight a run lost, or gained, between what went in and what came out. */
export interface RunWeights {
  inG: number;
  outG: number;
  /** What the recipe expected to come out; null where it expects no figure. */
  expectedG: number | null;
  /** Below zero the output outweighs what went in. */
  percent: number;
  expectedPercent: string | null;
  /** False once the loss is past the range the recipe allows. */
  withinExpected: boolean;
}

export interface RunResult {
  /** Null for an output counted in pieces and for a run nothing weighs. */
  weights: RunWeights | null;
  /** The recipe's figure for the output, in the output's unit. */
  expectedOutput: number | null;
  /** Null while an ingredient has no known cost. */
  unitCost: string | null;
  /** What the recipe priced one unit at when the run closed. */
  recipeUnitCost: number | null;
}

function weightsOf(order: ProductionOrder): RunWeights | null {
  const loss = order.processing_loss;
  if (!loss) return null;
  const inG = Number(loss.weight_in_g);
  const expected =
    loss.expected_percent == null ? null : Number(loss.expected_percent);
  return {
    inG,
    outG: Number(loss.weight_out_g),
    expectedG: expected === null ? null : inG * (1 - expected / 100),
    percent: Number(loss.percent),
    expectedPercent: loss.expected_percent ?? null,
    withinExpected: loss.expected,
  };
}

/** What one unit was priced at by the formula, where every ingredient had a rate. */
function recipeUnitCostOf(order: ProductionOrder): number | null {
  const planned = Number(order.planned_qty);
  if (
    !order.recipe_id ||
    order.estimated_total_cost == null ||
    !(planned > 0) ||
    estimatedUnpricedLinesOf(order).length > 0
  ) {
    return null;
  }
  return Number(order.estimated_total_cost) / planned;
}

/**
 * A completed run against its recipe. `measured` says the output is a weight or
 * a volume: only such a run has a loss to show.
 */
export function runResult(
  order: ProductionOrder,
  measured: boolean,
): RunResult {
  const weights = measured ? weightsOf(order) : null;
  let expectedOutput: number | null = null;
  if (weights?.expectedG != null && weights.outG > 0) {
    // The recipe's expected weight, counted in the output's own unit.
    expectedOutput =
      (Number(order.actual_qty) * weights.expectedG) / weights.outG;
  } else if (order.recipe_id) {
    expectedOutput = Number(order.planned_qty);
  }
  return {
    weights,
    expectedOutput,
    unitCost:
      unpricedLinesOf(order).length > 0 ? null : (order.unit_cost ?? null),
    recipeUnitCost: recipeUnitCostOf(order),
  };
}
