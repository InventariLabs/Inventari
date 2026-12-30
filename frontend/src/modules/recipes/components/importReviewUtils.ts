import type { Uom } from "@/types";
import type { PreviewIngredient } from "@/modules/recipes/types/nutrition";
import { isSpiceQuantity } from "../utils";
import type { IngredientDraft, ImportedLine } from "./RecipeIngredientRow";

export function willBeSpice(
  quantity: string,
  uomId: string | null,
  allUoms: Uom[],
): boolean {
  if (!uomId) return false;
  const qty = parseFloat(quantity);
  if (isNaN(qty)) return false;
  const sym = allUoms.find((u) => u.id === uomId)?.symbol ?? null;
  return isSpiceQuantity(qty, sym);
}

/** A named line with no unit: its amount could not be weighed or shopped for. */
export function lacksUnit(ing: { name: string; uom_id?: string | null }) {
  return ing.name.trim() !== "" && !ing.uom_id;
}

export function composeDisplayText(
  name: string,
  quantity: number,
  unit: string,
): string | null {
  const named = name.trim();
  if (!named) return null;
  const measure = unit.trim();
  return measure
    ? `${named} - ${quantity} ${measure}`
    : `${named} - ${quantity}`;
}

const places = (value: number) => parseFloat(value.toFixed(3));

/** A parsed ingredient as the recipe page edits it, in the converted amount. */
export function previewToRow(
  ing: Pick<PreviewIngredient, "name" | "quantity"> &
    Partial<PreviewIngredient>,
  key: number,
): IngredientDraft {
  const hasOriginal =
    ing.original_quantity != null && ing.original_unit_text != null;
  const uomId = ing.uom_id ?? null;
  return {
    _key: key,
    name: ing.name,
    quantity: String(places(ing.quantity)),
    uom_id: uomId,
    uom_symbol: null,
    template_id: ing.template_id ?? null,
    template_name: ing.template_name ?? null,
    ingredient_group_name: ing.group_name ?? null,
    section_name: ing.section_name ?? null,
    is_optional: ing.is_optional ?? false,
    is_spice: ing.is_spice ?? false,
    allergens: ing.allergens ?? [],
    original_unit_text: hasOriginal ? ing.original_unit_text : null,
    picking_skip: null,
    sort_order: key,
    calories_kcal_per_100g: "",
    price: "",
    price_uom_id: null,
    imported: {
      sourceText: ing.original_text ?? null,
      unreadUnit: uomId ? null : (ing.original_unit_text ?? null),
      uomId,
      quantity: places(ing.quantity),
      originalQuantity: hasOriginal ? (ing.original_quantity ?? null) : null,
      unitDisplay: hasOriginal ? (ing.unit_display ?? null) : null,
    },
  };
}

/**
 * The source's own measure of an imported line as it is saved. It follows the
 * amount in proportion, and is dropped once the unit the import had read is
 * changed, when the two would no longer say the same.
 */
export function importedMeasure(
  imported: ImportedLine,
  line: {
    name: string;
    quantity: number;
    uom_id?: string | null;
    original_unit_text?: string | null;
  },
) {
  const { originalQuantity, uomId } = imported;
  const text = line.original_unit_text;
  if (!text || originalQuantity == null || (uomId && line.uom_id !== uomId)) {
    return {
      display_text: null,
      original_quantity: null,
      original_unit_text: null,
    };
  }
  const ratio = imported.quantity ? line.quantity / imported.quantity : 1;
  const quantity = places(originalQuantity * ratio);
  return {
    display_text: composeDisplayText(
      line.name,
      quantity,
      imported.unitDisplay ?? text,
    ),
    original_quantity: quantity || null,
    original_unit_text: text,
  };
}
