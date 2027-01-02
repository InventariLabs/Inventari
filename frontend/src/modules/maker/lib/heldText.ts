import type { TFunction } from "i18next";
import { quantityText } from "@/modules/maker/lib/quantityText";
import { readableQty } from "@/modules/maker/lib/readableQty";

/**
 * What a short ingredient has standing on hold, in words; null where it has
 * nothing. Without it a held batch reads as no stock at all.
 */
export function heldText(
  t: TFunction<"maker">,
  item: { held?: string | null; uom_symbol?: string | null },
): string | null {
  if (!(Number(item.held) > 0)) return null;
  const shown = readableQty(item.held ?? null, item.uom_symbol);
  return t("maker:shortage.held", {
    quantity: quantityText(t, shown.qty, shown.symbol),
  });
}
