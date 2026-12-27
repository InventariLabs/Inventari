import type { TFunction } from "i18next";
import { useProductionOrders } from "@/modules/maker/hooks/useProduction";

/**
 * How many open drafts read a BOM when they close (null while unknown). An edit
 * to the BOM changes the ingredients each takes; its planned amount stays. The
 * confirmations of such edits quote the count.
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
  // Not answered yet, or failed.
  if (isError || !data) return null;
  return data.items.filter((order) => order.recipe_id === recipe.id).length;
}

/**
 * What a change to a recipe does to the open drafts.
 *
 * ``keep-plan``: what a batch makes changed. The drafts keep their planned
 * amount, and the recipe is read again when they close. ``change``: what goes
 * in changed, which moves the ingredients a draft takes.
 */
export type OpenDraftsEffect = "change" | "keep-plan";

/**
 * The sentence about the open drafts: their count, nothing for zero, and that
 * the count is unknown when it is null, since unknown is not "no drafts".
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
