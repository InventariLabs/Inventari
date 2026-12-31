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

/** The ingredients that went into a run and that its weights leave out. */
export function leftOutOfWeight(order: ProductionOrder): string[] {
  // A closed run says it itself; its lines carry no weights.
  if (order.status !== "IN_PROGRESS") return order.unweighed_ingredients ?? [];
  const names = (order.lines ?? [])
    .filter(
      (line) => line.grams_per_unit == null && Number(line.consumed_qty) > 0,
    )
    .flatMap((line) => line.child_template_name ?? []);
  return [...new Set(names)];
}
