import { useTranslation } from "react-i18next";
import { UnitCostValue } from "@/modules/maker/components/UnitCostValue";
import type { RecipeCatalogItem } from "@/modules/maker/types/maker";

interface RecipeUnitCostProps {
  recipe: RecipeCatalogItem;
  /** `inline` (cards) puts the label beside the figure; `stacked` (table cells)
   * puts it under it. */
  layout?: "inline" | "stacked";
}

/**
 * The recipe's unit cost with the label that says which quantity it is: "after
 * last run" for a run's figure, "estimated" for a never-run recipe, and a dash
 * where there is nothing to compute from. Shared by the card and the table.
 */
export function RecipeUnitCost({
  recipe,
  layout = "inline",
}: RecipeUnitCostProps) {
  const { t } = useTranslation("maker");

  // How many ingredients have no price. With any, there is no cost per unit,
  // and the line under the dash says so.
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
        // An estimate's note must not speak of ingredients of "the last run".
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

  // The whole batch's cost over what came out: a run that made more than
  // planned does not show what a normal batch costs. In a `whitespace-nowrap`
  // table cell the note wraps within a narrow box, so it cannot widen the
  // column.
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
        {/* After a run the gap is in the stock it took, whatever prices were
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
