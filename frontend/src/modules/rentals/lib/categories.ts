import { categoryLabel } from "@/module-public-sdk";

/** The categories of listed things. An organization's own has a name and no code. */
export interface Categorised {
  category_code?: string | null;
  category_name?: string | null;
}

/** What tells one category from another; the reader sees its label instead. */
export function categoryKey(row: Categorised): string {
  return row.category_code || row.category_name || "";
}

/** Each category present, by key, under the label the reader sees. */
export function categoriesOf(
  rows: Categorised[],
  t: Parameters<typeof categoryLabel>[0],
): Map<string, string> {
  return new Map(
    rows
      .filter(categoryKey)
      .map((row) => [
        categoryKey(row),
        categoryLabel(t, row.category_code, row.category_name ?? ""),
      ]),
  );
}
