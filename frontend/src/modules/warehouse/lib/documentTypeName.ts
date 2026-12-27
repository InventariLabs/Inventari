import type { TFunction } from "i18next";

import type { DocumentType } from "@/modules/warehouse/types";

/**
 * The stock name of a type, with the organization's label beside it when it
 * adds something. A label never replaces the name: national presets store bare
 * codes ("WA", "PZ").
 */
export function documentTypeName(
  t: TFunction,
  type: DocumentType,
  customLabel?: string | null,
): string {
  const stock = t(`types.${type}`);
  if (!customLabel || stock.includes(customLabel)) return stock;
  return `${stock} (${customLabel})`;
}
