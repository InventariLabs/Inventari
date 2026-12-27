import { Uom } from "@/types";
import type { ItemFormData } from "./useItemForm";

/**
 * Restates a quantity in a new unit: converted through the factors within one category
 * (500 g is 0.5 kg), cleared across categories, which have no conversion.
 */
export function convertQuantity(
  quantity: string,
  from: Uom | null,
  to: Uom | null,
): string {
  if (!quantity) return quantity;
  if (!from || !to || from.id === to.id) return quantity;
  if (from.category_id !== to.category_id) return "";

  const value = parseFloat(quantity);
  // The wire carries a factor as a decimal string.
  const fromFactor = Number(from.factor);
  const toFactor = Number(to.factor);
  if (isNaN(value) || !toFactor) return quantity;

  const converted = (value * fromFactor) / toFactor;
  // Trim the float noise that 500 / 1000 * 1000 leaves behind.
  return String(Number(converted.toFixed(6)));
}

/**
 * The form edits the product's unit weight, kept on its template; the item carries only
 * a computed total (ADR-015).
 */
export function templateWeight(
  initialData: Partial<ItemFormData> | undefined,
): {
  weight?: string;
  weight_uom_id?: string;
} {
  const template = initialData?.template as
    { weight_value?: number | null; weight_uom_id?: string | null } | undefined;
  if (!template?.weight_value) return {};
  return {
    weight: String(template.weight_value),
    weight_uom_id: template.weight_uom_id ?? undefined,
  };
}
