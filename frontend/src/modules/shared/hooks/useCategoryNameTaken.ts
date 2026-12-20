import { useTranslation } from "react-i18next";
import { categoryLabel } from "@/lib/i18nHelpers";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import type { CategoryDTO } from "@/types";

/**
 * Whether another category already goes by this name on screen.
 *
 * A seeded category is stored under its English name and shown under its
 * code's translation, so only the client can tell that "Nabiał" is taken by
 * the stored "Dairy"; the server compares stored names. An edit that keeps
 * its name is never refused for a twin that already exists.
 */
export function useCategoryNameTaken(
  name: string,
  editing: CategoryDTO | null = null,
): boolean {
  const { t } = useTranslation(["categories", "common"]);
  const { data: categories, isError } = useAllCategories();
  const key = (value: string) => value.trim().toLocaleLowerCase();
  const wanted = key(name);
  if (!wanted || (editing && wanted === key(editing.name))) return false;
  // Unread is not empty: with nothing to compare against, the server's own
  // check is the one left.
  if (isError || !categories) return false;
  return categories.some(
    (c) =>
      c.id !== editing?.id && key(categoryLabel(t, c.code, c.name)) === wanted,
  );
}
