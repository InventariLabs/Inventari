import { formatQuantityLocalized } from "@/lib/i18nHelpers";

/**
 * A quantity and its unit inside a sentence: the space between the two does
 * not break, so a narrow screen never leaves "60" on one line and "g" on the
 * next.
 */
export function quantityText(
  ...args: Parameters<typeof formatQuantityLocalized>
): string {
  return formatQuantityLocalized(...args).replace(/ /g, "\u00a0");
}
