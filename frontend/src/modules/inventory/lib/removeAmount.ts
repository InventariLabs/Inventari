import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { TranslateFn } from "@/types/i18n";
import type { Item } from "@/types";

/** The units so small that one of them is nobody's portion. */
const SMALL_MEASURES = new Set(["mg", "g", "ml"]);

/**
 * Whether taking some of the record asks how much rather than offering one
 * unit: one gram of an 800 g bag is not an amount anybody takes.
 */
export function asksForRemoveAmount(
  item: { uom?: { symbol?: string | null } | null } | null | undefined,
): boolean {
  return SMALL_MEASURES.has(item?.uom?.symbol ?? "");
}

/**
 * The words of a button that opens the remove sheet: the label it shows and
 * the name a screen reader hears, which adds the product. They promise one
 * unit only where the sheet opens on one, so the button never names an amount
 * the sheet does not offer.
 */
export function removeTriggerWords(
  t: TranslateFn,
  item: Item,
): { label: string; name: string } {
  if (asksForRemoveAmount(item)) {
    return {
      label: t("items:actions.consume"),
      name: t("items:actions.consumeFor", { name: item.name }),
    };
  }
  const amount = formatQuantityLocalized(
    t,
    1,
    item.uom?.symbol,
    item.uom?.rounding,
  );
  return {
    label: t("items:actions.consume1unit", { amount }),
    name: t("items:actions.consume1unitFor", { name: item.name, amount }),
  };
}
