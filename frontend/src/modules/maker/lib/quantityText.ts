import { formatQuantityLocalized } from "@/lib/i18nHelpers";

/**
 * A quantity and its unit inside a sentence, with non-breaking spaces so a
 * narrow screen never splits "60" from "g".
 */
export function quantityText(
  ...args: Parameters<typeof formatQuantityLocalized>
): string {
  return formatQuantityLocalized(...args).replace(/ /g, "\u00a0");
}

/**
 * A quantity in a sentence that writes its own full stop: the dot of an
 * abbreviated unit ("szt.", "pcs.") is dropped.
 */
export function sentenceQuantity(
  ...args: Parameters<typeof formatQuantityLocalized>
): string {
  return quantityText(...args).replace(/(?<!\.)\.(?!\.)$/, "");
}
