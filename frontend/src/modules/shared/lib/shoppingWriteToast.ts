type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** What a "put a recipe on a shopping list" write counted. */
interface ShoppingWriteResult {
  added_count: number;
  /** Existing open lines whose quantity changed, raised or lowered. */
  changed_count?: number;
  /** Older name for the same count, for answers without `changed_count`. */
  raised_count?: number;
  /** Open recipe lines dropped because nothing is short for them. */
  removed_count?: number;
  /** Goods the list already asks for in full. */
  already_listed_count?: number;
}

interface ShoppingWriteCounts {
  added: number;
  changed: number;
  removed: number;
  listed: number;
  written: number;
}

/**
 * The rows a recipe write added, changed and removed. A row lowered counts as
 * changed too. `raised_count` is read for answers without `changed_count`.
 */
export function shoppingWriteCounts(
  result: ShoppingWriteResult,
): ShoppingWriteCounts {
  const added = result.added_count;
  const changed = result.changed_count ?? result.raised_count ?? 0;
  const removed = result.removed_count ?? 0;
  const listed = result.already_listed_count ?? 0;
  return {
    added,
    changed,
    removed,
    listed,
    written: added + changed + removed,
  };
}

function capitalizeFirst(text: string): string {
  return text.length === 0 ? text : text[0].toLocaleUpperCase() + text.slice(1);
}

/**
 * The toast sentence for a recipe write: each count above zero is named by what
 * happened to those rows, so added and changed rows are never summed. `null`
 * when nothing was written.
 */
export function shoppingWriteMessage(
  t: Translate,
  counts: ShoppingWriteCounts,
  listName?: string | null,
): string | null {
  const parts: string[] = [];
  if (counts.added > 0) {
    parts.push(t("common:shoppingWrite.added", { count: counts.added }));
  }
  if (counts.changed > 0) {
    parts.push(t("common:shoppingWrite.changed", { count: counts.changed }));
  }
  if (counts.removed > 0) {
    parts.push(t("common:shoppingWrite.removed", { count: counts.removed }));
  }
  if (parts.length === 0) return null;
  const text = parts
    .map((part, index) => (index === 0 ? capitalizeFirst(part) : part))
    .join(", ");
  return listName
    ? t("common:shoppingWrite.withList", { text, list: listName })
    : text;
}
