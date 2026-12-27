import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { TranslateFn } from "@/types/i18n";
import type { Item } from "@/types";

/** An amount as the reader said it, in a unit other than the record's. */
export interface SaidAmount {
  quantity: number;
  uomId: string;
  symbol: string;
  rounding: string;
}

/** The units so small that one of them is nobody's portion. */
const SMALL_MEASURES = new Set(["mg", "g", "ml"]);

/**
 * Whether removing asks how much rather than offering one unit: 1 g of an 800 g bag is
 * not an amount anybody takes.
 */
export function asksForRemoveAmount(
  item: { uom?: { symbol?: string | null } | null } | null | undefined,
): boolean {
  return SMALL_MEASURES.has(item?.uom?.symbol ?? "");
}

/** The remove button's words name one unit only where the sheet opens on one. */
export function removeTriggerLabel(t: TranslateFn, item: Item): string {
  if (asksForRemoveAmount(item)) return t("items:actions.consume");
  const amount = formatQuantityLocalized(
    t,
    1,
    item.uom?.symbol,
    item.uom?.rounding,
  );
  return t("items:actions.consume1unit", { amount });
}
