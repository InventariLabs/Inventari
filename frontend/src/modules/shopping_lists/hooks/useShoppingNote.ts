import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type {
  ShoppingListItem,
  ShoppingNoteData,
} from "@/modules/shopping_lists/types/shopping";
import { formatDateMedium, formatQuantityValue } from "@/utils/formatters";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";

/**
 * The service-composed note, re-told in the reader's language. The backend
 * froze the generation run's language into `notes`; the structured parts in
 * `note_data` let the card compose the same sentences now — including the
 * unit symbols, which go through `common:units` like everywhere else.
 */
/**
 * The recipe a line stored before the recipe travelled as data. Those lines
 * carry only the sentence, in the language of whoever pressed the button;
 * the five ways the server wrote it are known, so the recipe can be read
 * back out and re-told in the reader's language.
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
  // Composed here, the quantities would lose their units; the stored note
  // tells the same story in the language it was generated in.
  if (!data || unitsFailed) return item.notes ? [item.notes] : [];

  const parts: string[] = [];
  const unitLabel = (uomId: string | null | undefined) => {
    if (!uomId) return "";
    const symbol = uomsById.get(uomId);
    if (!symbol) return "";
    return t(`common:units.${symbol}`, { defaultValue: symbol });
  };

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
      [formatQuantityValue(qty), unitLabel(uomId)].filter(Boolean).join(" ");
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
  // None of the generated parts: `notes` is not their fallback but what the
  // reader wrote, and it stays beside the order reference.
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
 * A line's note in parts. With structured parts it is composed here, in the
 * reader's language; without them the stored sentence (`notes`) is the note.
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
