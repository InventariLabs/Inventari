import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * What the ingredients of a started run weigh, in grams, by the grams per unit
 * the server uses. A line nothing weighs is left out; null when none does.
 */
export function putInGrams(order: ProductionOrder): number | null {
  const weighed = (order.lines ?? []).filter(
    (line) => line.grams_per_unit != null,
  );
  const grams = weighed.reduce(
    (sum, line) =>
      sum + Number(line.consumed_qty) * Number(line.grams_per_unit),
    0,
  );
  return grams > 0 ? grams : null;
}
