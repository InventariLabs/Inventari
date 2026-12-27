import type { TFunction } from "i18next";

/**
 * The on-screen name of a category's group: a seeded code gets its translation
 * (`categories:groups.*`, not a map here, as this belongs to no vertical), anything
 * else renders as typed. Shared so the category form and the list name a group alike.
 */
export function categoryGroupLabel(t: TFunction, group: string): string {
  return t(`categories:groups.${group}`, { defaultValue: group });
}

/** `group_label` only: one source, owned by the organisation. */
export function categoryGroup(category: {
  group_label?: string | null;
}): string | null {
  return category.group_label ?? null;
}

/** The distinct groups present in a set of categories, sorted. */
export function categoryGroups(
  categories: readonly { group_label?: string | null }[],
): string[] {
  const groups = new Set<string>();
  for (const category of categories) {
    const group = categoryGroup(category);
    if (group) groups.add(group);
  }
  return Array.from(groups).sort();
}
