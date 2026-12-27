import type { TFunction } from "i18next";
import { quantityText } from "@/modules/maker/lib/quantityText";
import { formatDecimalQty } from "@/utils/formatters";

/**
 * A weight in grams as a kitchen scale reads it: from one kilogram up in
 * kilograms to ten grams, below in whole grams, under ten grams to a tenth.
 */
export function weight(
  t: TFunction<"maker">,
  grams: string | number | null | undefined,
): string {
  const value = Number(grams ?? 0);
  if (Math.abs(value) >= 1000) {
    return quantityText(t, formatDecimalQty(String(value / 1000), 2), "kg");
  }
  const shown =
    Math.abs(value) >= 10
      ? String(Math.round(value))
      : formatDecimalQty(String(value), 1);
  return quantityText(t, shown, "g");
}
