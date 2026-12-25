/** Whether any of a record's words holds the phrase; an empty phrase fits all. */
export function matchesSearch(
  phrase: string,
  ...words: (string | null | undefined)[]
): boolean {
  const needle = phrase.trim().toLowerCase();
  return !needle || words.some((word) => word?.toLowerCase().includes(needle));
}
