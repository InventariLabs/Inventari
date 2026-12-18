import type { TFunction } from "i18next";
import { useProductionOrders } from "@/modules/maker/hooks/useProduction";

/**
 * How many open drafts read a BOM when they close (null while unknown).
 *
 * A draft takes its ingredients from the BOM at that moment, so an edit to
 * the BOM changes each of them; the amount it was planned at stays its own.
 * The confirmations of such edits say how many, and which of the two moves.
 */
export function useOpenDraftsOfRecipe(
  recipe: { id: string; output_template_id: string },
  /** Read only while a confirmation that quotes the count is open. */
  enabled: boolean,
): number | null {
  const { data, isError } = useProductionOrders(
    {
      status: "DRAFT",
      output_template_id: recipe.output_template_id,
      limit: 200,
    },
    { enabled },
  );
  // Null is "not known": the read has not answered or failed.
  if (isError || !data) return null;
  return data.items.filter((order) => order.recipe_id === recipe.id).length;
}

/**
 * What a change to a recipe does to the open drafts, as their confirmation
 * says it.
 *
 * ``keep-plan`` is for a change to what a batch makes: the drafts keep the
 * amount they were planned at, and the recipe is read again when they close.
 * ``change`` is for a change to what goes in, which moves the ingredients a
 * draft takes.
 */
export type OpenDraftsEffect = "change" | "keep-plan";

/**
 * What a confirmation says about the open drafts: their count, nothing when
 * there are none, and that the count is unknown when the read has not
 * answered — an unknown count is not "no drafts".
 */
export function openDraftsSentence(
  t: TFunction,
  openDrafts: number | null,
  effect: OpenDraftsEffect = "change",
): string | null {
  const keepsPlan = effect === "keep-plan";
  if (openDrafts === null) {
    return keepsPlan
      ? t("maker:composition.openDraftsKeepPlanUnknown")
      : t("maker:composition.openDraftsUnknown");
  }
  if (openDrafts === 0) return null;
  return keepsPlan
    ? t("maker:composition.openDraftsKeepPlan", { number: openDrafts })
    : t("maker:composition.openDraftsChange", { number: openDrafts });
}
