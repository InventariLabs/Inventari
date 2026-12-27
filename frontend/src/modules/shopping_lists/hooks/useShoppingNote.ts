import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type {
  ShoppingListItem,
  ShoppingNoteData,
} from "@/modules/shopping_lists/types/shopping";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatDateMedium, formatQuantityValue } from "@/utils/formatters";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";

/**
 * Retells a generated note in the reader's language: `notes` is frozen in the language
 * it was generated in, while `note_data` carries the parts, unit symbols included
 * (`common:units`).
 */
/**
 * The recipe of an old line that carries only the sentence, in the language of whoever
 * added it: read back out of the five wordings the server used.
 */
const LEGACY_FOR_RECIPE =
  /^(?:For recipe|Do przepisu|Für Rezept|Pour la recette|Para la receta)\s*:\s(.+)$/;

function legacyRecipe(item: ShoppingListItem): string | null {
  if (item.source !== "recipe" || !item.notes) return null;
  return LEGACY_FOR_RECIPE.exec(item.notes)?.[1] ?? null;
}

function noteParts(
  item: ShoppingListItem,
  uomsById: Map<string, string>,
  unitsFailed: boolean,
  t: TFunction,
): string[] {
  const data = item.note_data as ShoppingNoteData | null | undefined;
  const oldRecipeNote = data ? null : legacyRecipe(item);
  if (oldRecipeNote) {
    return [t("shopping_lists:notes.forRecipe", { recipe: oldRecipeNote })];
  }
  // Composed without the units the quantities would lose them, so fall back to the
  // stored note, in the language it was generated in.
  if (!data || unitsFailed) return item.notes ? [item.notes] : [];

  const parts: string[] = [];
  const unitOf = (uomId: string | null | undefined) =>
    uomId ? unitLabel(t, uomsById.get(uomId)) : "";

  if (data.needed_by) {
    parts.push(
      t("shopping_lists:notes.neededBy", {
        date: formatDateMedium(data.needed_by),
      }),
    );
  }
  const cs = data.check_stock;
  if (cs) {
    const stated = (qty: number | string, uomId: string | null) =>
      [formatQuantityValue(qty), unitOf(uomId)].filter(Boolean).join(" ");
    parts.push(
      t("shopping_lists:notes.checkStock", {
        available: stated(cs.available_qty, cs.available_uom_id),
        required: stated(cs.required_qty, cs.required_uom_id),
      }),
    );
  }
  if (data.for_recipe) {
    parts.push(
      t("shopping_lists:notes.forRecipe", { recipe: data.for_recipe }),
    );
  }
  if (data.matched_by_name) {
    parts.push(
      t("shopping_lists:notes.matchedByName", {
        product: data.matched_by_name,
      }),
    );
  }
  // With none of the generated parts `notes` is what the reader wrote, not their
  // fallback, and it stays beside the order reference.
  const generated =
    data.needed_by ||
    data.check_stock ||
    data.matched_by_name ||
    data.for_recipe;
  if (!generated && item.notes) parts.push(item.notes);
  if (data.converted_to_po) {
    parts.push(
      t("shopping_lists:notes.convertedToPo", {
        number: data.converted_to_po,
      }),
    );
  }
  return parts;
}

/**
 * A line's note in parts: composed in the reader's language from the structured parts,
 * or the stored sentence (`notes`) without them.
 */
export function useShoppingNote(item: ShoppingListItem): string[] {
  const { t } = useTranslation(["shopping_lists", "common"]);
  const { data: uoms = [], isError: unitsFailed } = useFlatUoms();
  const uomsById = useMemo(
    () => new Map(uoms.map((u) => [u.id, u.symbol])),
    [uoms],
  );
  return noteParts(item, uomsById, unitsFailed, t);
}
