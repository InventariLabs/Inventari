/** The categories of listed things. An organization's own has a name and no code. */
export interface Categorised {
  category_code?: string | null;
  category_name?: string | null;
}

export function categoryKey(row: Categorised): string {
  return row.category_code || row.category_name || "";
}

/** Each category present, by key, under the label the reader sees. */
export function categoriesOf(
  rows: Categorised[],
  label: (code: string | null | undefined, name: string) => string,
): Map<string, string> {
  return new Map(
    rows
      .filter(categoryKey)
      .map((row) => [
        categoryKey(row),
        label(row.category_code, row.category_name ?? ""),
      ]),
  );
}
