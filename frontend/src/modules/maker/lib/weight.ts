import type { TFunction } from "i18next";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";

/** A weight in grams as a person reads it: kilograms from one kilogram up. */
export function weight(
  t: TFunction<"maker">,
  grams: string | number | null | undefined,
): string {
  const value = Number(grams ?? 0);
  return Math.abs(value) >= 1000
    ? formatQuantityLocalized(t, String(value / 1000), "kg")
    : formatQuantityLocalized(t, String(value), "g");
}
