import type { Reference } from "@/modules/maker/lib/scaleRun";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * What a closed run from its ingredients put in, as the start of a run made
 * again: a class is keyed by the line it filled, with the product that filled
 * it.
 *
 * Undefined for a run sized by its output. An ingredient made on the way (a
 * brine the shelf was short of) is recorded as its own ingredients, summed with
 * the same ones of other lines, so its rows cannot be read back as the recipe's
 * lines.
 */
export function referenceOf(order: ProductionOrder): Reference | undefined {
  const stated = order.from_ingredients?.ingredients;
  if (!stated || stated.length === 0) return undefined;
  const reference: Reference = {};
  for (const each of stated) {
    const line = each.fills ?? each.template_id;
    reference[line] = {
      qty: Number(each.qty),
      uomId: each.uom_id ?? null,
      ...(each.fills && {
        product: { id: each.template_id, name: each.name ?? "" },
      }),
    };
  }
  return reference;
}
