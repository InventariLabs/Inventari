import { useTranslation } from "react-i18next";
import { UnitCostValue } from "@/modules/maker/components/UnitCostValue";
import type { RecipeCatalogItem } from "@/modules/maker/types/maker";

interface RecipeUnitCostProps {
  recipe: RecipeCatalogItem;
  /** `inline` (cards) puts the label beside the figure; `stacked` (table
   * cells) puts it under it. */
  layout?: "inline" | "stacked";
}

/**
 * The recipe's unit cost with the label that says which of the two
 * quantities it is.
 *
 * The card grew the label in one view while the table kept printing the
 * bare run figure under a heading that also covered the estimate — the
 * same two quantities met the same word in two views of one page. One
 * component, one rule: a run's figure reads "after last run", a never-run
 * recipe reads "estimated", and the dash survives only where there is
 * nothing to compute from.
 */
export function RecipeUnitCost({
  recipe,
  layout = "inline",
}: RecipeUnitCostProps) {
  const { t } = useTranslation("maker");

  // How many ingredients the figure has no price for: then there is no cost
  // per unit, and the line under the dash says so where everyone sees it.
  const missing =
    recipe.unit_cost != null
      ? recipe.uncosted_ingredients
      : recipe.estimated_unit_cost != null
        ? (recipe.estimated_uncosted_ingredients ?? 0)
        : 0;
  const gapId = `maker-unit-cost-gap-${recipe.id}`;
  const label =
    recipe.unit_cost != null
      ? t("catalog.unitCostAfterRun")
      : recipe.estimated_unit_cost != null
        ? t("catalog.unitCostEstimated")
        : t("catalog.unitCost");
  const value = (
    <span className="font-medium text-on tabular-nums">
      {recipe.unit_cost != null ? (
        <UnitCostValue
          value={recipe.unit_cost}
          uncosted={recipe.uncosted_ingredients}
          describedBy={missing > 0 ? gapId : undefined}
        />
      ) : recipe.estimated_unit_cost != null ? (
        // An estimate is not a run: the unpriced note has to say so instead
        // of claiming an ingredient of "the last run" that never happened.
        <UnitCostValue
          value={recipe.estimated_unit_cost}
          uncosted={recipe.estimated_uncosted_ingredients ?? 0}
          note={t("catalog.estimateCostIncomplete", {
            count: recipe.estimated_uncosted_ingredients ?? 0,
          })}
          describedBy={missing > 0 ? gapId : undefined}
        />
      ) : (
        <UnitCostValue value={null} uncosted={0} />
      )}
    </span>
  );

  // The figure is the whole batch's cost over what came out: when the run
  // made more than it planned, that is not what a normal batch costs.
  // In a table cell (`whitespace-nowrap`) the note wraps within a narrow
  // box, so one long sentence cannot widen the column toward Availability.
  const overproduced =
    recipe.unit_cost != null && recipe.last_run_overproduced ? (
      <span
        className={`block text-[10px] font-normal text-on-warning${
          layout === "stacked"
            ? " max-w-[12rem] whitespace-normal text-right"
            : ""
        }`}
        data-testid="maker-recipe-unit-cost-overproduced"
      >
        {t("catalog.unitCostOverproduced")}
      </span>
    ) : null;

  const gap =
    missing > 0 ? (
      <span
        id={gapId}
        className={`block text-[10px] font-normal text-on-warning${
          layout === "stacked"
            ? " max-w-[12rem] whitespace-normal text-right"
            : ""
        }`}
        data-testid="maker-recipe-unit-cost-missing"
      >
        {/* After a run the gap is in the stock it took, whatever prices are
            typed in the recipe since; an estimate reads those too. */}
        {recipe.unit_cost != null
          ? t("catalog.unitCostMissingStockPrices", { count: missing })
          : t("catalog.unitCostMissingPrices", { count: missing })}
      </span>
    ) : null;

  if (layout === "stacked") {
    return (
      <span className="inline-flex flex-col items-end">
        {value}
        <span className="text-[10px] font-normal text-on-muted">{label}</span>
        {gap}
        {overproduced}
      </span>
    );
  }
  return (
    <>
      <span className="text-on-muted">{label}</span> {value}
      {gap}
      {overproduced}
    </>
  );
}
