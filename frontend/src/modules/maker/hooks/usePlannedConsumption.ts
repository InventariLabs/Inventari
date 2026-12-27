import { useMemo } from "react";
import { useCostBreakdown } from "@/modules/maker/hooks/useCostBreakdown";
import { useMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import type {
  ShortageEntry,
  ProductionOrder,
} from "@/modules/maker/types/maker";

/**
 * What a production order will take, before it takes anything. Order lines are
 * written at completion, so a draft's come from the breakdown of its formula.
 *
 * Asked for `order.recipe_id`, not for the product's default formula:
 * completion consumes by the order's, and the two differ once a product has a
 * second one.
 *
 * Which ingredients are short comes from the server (`shortage_items`), the
 * list completion refuses with. A forecast made in the browser could disagree
 * with it.
 */
export function usePlannedConsumption(order: ProductionOrder | undefined) {
  const { data: recipe } = useMakerRecipe(order?.recipe_id ?? undefined);
  const isPlanned = order?.status === "DRAFT";
  const { data: breakdown } = useCostBreakdown(
    isPlanned ? order?.output_template_id : undefined,
    order?.planned_qty ?? "0",
    order?.recipe_id,
    // A run from ingredients takes what it states, not the formula's share.
    order?.from_ingredients ? order.id : undefined,
  );

  const shortages = useMemo(() => {
    const map = new Map<string, ShortageEntry>();
    for (const item of order?.shortage_items ?? []) {
      map.set(item.child_template_id, item);
    }
    return map;
  }, [order?.shortage_items]);

  return {
    /** Nothing has left stock yet. */
    isPlanned,
    entries: breakdown?.entries,
    /** The server refuses a run that would consume nothing. */
    bomIsEmpty: recipe?.lines?.length === 0,
    /** By template id, from the server's own list. */
    shortages,
    hasShortage: shortages.size > 0,
  };
}
