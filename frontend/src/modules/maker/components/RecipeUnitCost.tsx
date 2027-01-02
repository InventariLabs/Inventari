import { useTranslation } from "react-i18next";
import { unitLabel } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { UnitCostValue } from "@/modules/maker/components/UnitCostValue";
import type { RecipeCatalogItem } from "@/modules/maker/types/maker";

interface RecipeUnitCostProps {
  recipe: RecipeCatalogItem;
  /** `inline` (cards) puts the label beside the figure; `stacked` (table cells)
   * puts it under it; `brief` (phone rows) keeps to the figure and what it
   * lacks. */
  layout?: "inline" | "stacked" | "brief";
}

/** The cost a recipe is shown with: its last run's, else today's estimate. */
function unitCostOf(recipe: RecipeCatalogItem) {
  if (recipe.unit_cost != null) {
    return {
      source: "run" as const,
      value: recipe.unit_cost,
      uncosted: recipe.uncosted_ingredients,
      // A run is counted in the product's unit, a recipe in the one it states.
      unit: recipe.stock_uom_symbol,
    };
  }
  if (recipe.estimated_unit_cost != null) {
    return {
      source: "estimate" as const,
      value: recipe.estimated_unit_cost,
      uncosted: recipe.estimated_uncosted_ingredients ?? 0,
      unit: recipe.batch_yield_uom_symbol,
    };
  }
  return { source: null, value: null, uncosted: 0, unit: null };
}

/**
 * The recipe's unit cost with the label that says which quantity it is: "after
 * last run" for a run's figure, "estimated" for a never-run recipe, and a dash
 * where there is nothing to compute from. Shared by the card, the table and the
 * phone's row.
 */
export function RecipeUnitCost({
  recipe,
  layout = "inline",
}: RecipeUnitCostProps) {
  const { t } = useTranslation("maker");

  // With any ingredient unpriced there is no cost per unit, and the line under
  // the dash says so.
  const { source, value, uncosted, unit } = unitCostOf(recipe);
  const gapId = `maker-unit-cost-gap-${recipe.id}`;
  const label = {
    run:
      layout === "brief"
        ? t("catalog.unitCost")
        : t("catalog.unitCostAfterRun"),
    estimate: t("catalog.unitCostEstimated"),
    none: t("catalog.unitCost"),
  }[source ?? "none"];
  const figure = (
    <span className="font-medium text-on tabular-nums">
      <UnitCostValue
        value={value}
        uncosted={uncosted}
        unit={unitLabel(t, unit)}
        // An estimate's note must not speak of ingredients of "the last run".
        note={
          source === "estimate"
            ? t("catalog.estimateCostIncomplete", { count: uncosted })
            : undefined
        }
        describedBy={uncosted > 0 ? gapId : undefined}
      />
    </span>
  );

  // In a `whitespace-nowrap` table cell a note wraps within a narrow box, so it
  // cannot widen the column.
  const noteClass = cn(
    "block font-normal text-on-warning",
    layout === "brief" ? "text-xs" : "text-[10px]",
    layout === "stacked" && "max-w-[12rem] whitespace-normal text-right",
  );
  const gap = uncosted > 0 && (
    <span
      id={gapId}
      className={noteClass}
      data-testid="maker-recipe-unit-cost-missing"
    >
      {/* After a run the gap is in the stock it took, whatever prices were
          typed in the recipe since; an estimate reads those too. */}
      {source === "run"
        ? t("catalog.unitCostMissingStockPrices", { count: uncosted })
        : t("catalog.unitCostMissingPrices", { count: uncosted })}
    </span>
  );

  if (layout === "brief") {
    return (
      <span className="min-w-0">
        {label}: {figure}
        {gap}
      </span>
    );
  }

  // The whole batch's cost over what came out: a run that made more than
  // planned does not show what a normal batch costs.
  const overproduced = source === "run" && recipe.last_run_overproduced && (
    <span
      className={noteClass}
      data-testid="maker-recipe-unit-cost-overproduced"
    >
      {t("catalog.unitCostOverproduced")}
    </span>
  );

  if (layout === "stacked") {
    return (
      <span className="inline-flex flex-col items-end">
        {figure}
        <span className="text-[10px] font-normal text-on-muted">{label}</span>
        {gap}
        {overproduced}
      </span>
    );
  }
  return (
    <>
      <span className="text-on-muted">{label}</span> {figure}
      {gap}
      {overproduced}
    </>
  );
}
