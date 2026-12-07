import type { ProductionOrder } from "@/modules/maker/types/maker";

/** What a closing run weighed going in and coming out, and the share lost. */
export interface ClosingLoss {
  inG: number;
  outG: number;
  /** Of the weight that went in, negative when the output came out heavier. */
  percent: number;
}

/**
 * The loss a run in progress is about to close with: what its ingredients
 * weigh — as the start took them, or as corrected (`used`, ingredient → stock
 * quantity) — against `made` of its output, with the grams per unit the
 * server records the closing with. A line nothing weighs is left out, as the
 * server leaves it out; with no line weighed, an output nothing weighs or
 * nothing made, there is no loss to tell.
 */
export function closingLoss(
  order: ProductionOrder,
  used: Record<string, number>,
  made: number,
): ClosingLoss | null {
  const perOutput = Number(order.output_grams_per_unit ?? 0);
  if (!(perOutput > 0) || !(made > 0)) return null;
  const taken = new Map<string, { qty: number; perUnit: number | null }>();
  for (const line of order.lines ?? []) {
    const known = taken.get(line.child_template_id);
    taken.set(line.child_template_id, {
      qty: (known?.qty ?? 0) + Number(line.consumed_qty),
      perUnit: line.grams_per_unit == null ? null : Number(line.grams_per_unit),
    });
  }
  let inG = 0;
  for (const [templateId, { qty, perUnit }] of taken) {
    if (perUnit === null) continue;
    inG += (used[templateId] ?? qty) * perUnit;
  }
  if (!(inG > 0)) return null;
  const outG = made * perOutput;
  return { inG, outG, percent: ((inG - outG) / inG) * 100 };
}
