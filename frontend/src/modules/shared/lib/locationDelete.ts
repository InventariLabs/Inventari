import type { StorageLocationSummary } from "@/types";
import type { TranslateFn } from "@/types/i18n";

/**
 * What a location delete rebuilds, in the sentence its question adds.
 *
 * Only the direct children move, up to the deleted place's parent. A record
 * standing here blocks the delete, and one in a child stays there.
 *
 * The server counts the children in the full tree, because a child the listing
 * hides (archived, or filtered by module) moves too; the sentence says how many
 * the list does not show.
 *
 * `undefined` for a row the caller could not hand over: no sentence, never a
 * number the server did not count.
 */
export function locationDeleteConsequences(
  t: TranslateFn,
  row:
    | Pick<
        StorageLocationSummary,
        "direct_children_count" | "listed_children_count"
      >
    | undefined,
): string {
  if (!row) return "";
  const sentences: string[] = [];
  const children = row.direct_children_count;
  if (children > 0) {
    sentences.push(
      t("locations:edit.deleteMovesLocations", { count: children }),
    );
    if (children > row.listed_children_count) {
      sentences.push(
        t("locations:edit.deleteNotListed", {
          count: children - row.listed_children_count,
        }),
      );
    }
  }
  return sentences.map((sentence) => ` ${sentence}`).join("");
}
