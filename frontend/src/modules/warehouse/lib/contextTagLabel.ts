import type { TFunction } from "i18next";
import { categoryLabel } from "@/lib/i18nHelpers";
import type { CategoryDTO } from "@/types";

const SHOWN = 3;

/**
 * What a rule's category group is called: its categories, since the tag is only
 * an identifier. Says the name is not available when none stand behind it or
 * the list did not load.
 */
export function contextTagLabel(
  t: TFunction,
  categories: readonly CategoryDTO[],
  tag: string,
): string {
  const names = categories
    .filter((category) => category.context_tag === tag)
    .map((category) => categoryLabel(t, category.code, category.name));
  if (names.length === 0) return t("warehouse:putaway.nameUnavailable");
  const shown = names.slice(0, SHOWN).join(", ");
  return names.length > SHOWN ? `${shown} +${names.length - SHOWN}` : shown;
}
