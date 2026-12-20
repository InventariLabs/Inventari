import type { StorageLocationSummary } from "@/types";
import type { TranslateFn } from "@/types/i18n";

/**
 * What a location delete rebuilds, in the sentence its question adds.
 *
 * Only the direct children move up a level: the server lifts them onto the
 * deleted place's parent. Records are not moved — one standing here blocks
 * the delete, so the screens refuse it before the click, and one standing in
 * a child stays in its own place as the child moves. The number of children
 * is counted on the server from the full organization tree: a child the
 * listing hides (archived, or dropped by its module filter) moves all the
 * same. Where the list shows fewer than move, the sentence says how many it
 * does not show — the true number stays, and nothing on screen contradicts it.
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
