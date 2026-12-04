import type { Reference } from "@/modules/maker/lib/scaleRun";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * What a closed run put in, as the start of a run made again like it: the
 * ingredients as the person wrote them for a run from its ingredients — a
 * class keyed by the line it filled, with the product that filled it — and
 * what each line took for a run sized by its output.
 */
export function referenceOf(order: ProductionOrder): Reference {
  const reference: Reference = {};
  const stated = order.from_ingredients?.ingredients;
  if (stated && stated.length > 0) {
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
  // A line taken from two places is two rows of one ingredient.
  for (const line of order.lines ?? []) {
    const earlier = reference[line.child_template_id]?.qty ?? 0;
    reference[line.child_template_id] = {
      qty: earlier + Number(line.consumed_qty),
      uomSymbol: line.unit,
    };
  }
  return reference;
}
