import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, DollarSign } from "lucide-react";
import { useRecipeCost } from "../hooks/useRecipes";
import { Button } from "@/components/ui/Button";
import { CollapsibleDetailSection } from "./CollapsibleDetailSection";
import { formatMoney } from "@/utils/formatters";
import { StatFigure } from "@/module-sdk";

interface RecipeCostSectionProps {
  recipeId: string;
  activeServings: number;
  /**
   * Opens the recipe editor, where missing ingredient prices can be filled in.
   */
  onEditRecipe?: () => void;
}

export default function RecipeCostSection({
  recipeId,
  activeServings,
  onEditRecipe,
}: RecipeCostSectionProps) {
  const { t } = useTranslation("recipes");
  const [open, setOpen] = useState(false);

  // The page asks for this same cost, so the answer is shared; it also tells
  // the section whether the organization has a cost at all.
  const costQuery = useRecipeCost(recipeId, activeServings);
  const data = costQuery.data;

  if (data?.enabled === false) return null;

  const hint =
    data?.estimated_cost != null
      ? `${formatMoney(data.estimated_cost, data.currency ?? "")} · ${t(
          "cost.coverage",
          { pct: Math.round(data.cost_coverage * 100) },
        )}`
      : undefined;

  return (
    <CollapsibleDetailSection
      title={t("cost.title")}
      hint={hint}
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <>
        {costQuery.isLoading && (
          <div className="py-4 flex justify-center">
            <Loader2 size={18} className="animate-spin text-on-muted" />
          </div>
        )}

        {data && data.estimated_cost == null && (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-on-muted">
              {data.mixed_currencies
                ? t("cost.mixed_currencies")
                : t("cost.no_data")}
            </p>
            {onEditRecipe && (
              <Button
                variant="link"
                size="contentSm"
                onClick={onEditRecipe}
                className="px-0 text-xs min-h-touch md:min-h-0 min-w-touch md:min-w-0"
              >
                {t("common:form.edit")}
              </Button>
            )}
          </div>
        )}

        {data && data.estimated_cost != null && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <DollarSign size={16} className="text-accent-600" />
              <StatFigure>
                {formatMoney(data.estimated_cost, data.currency ?? "")}
              </StatFigure>
              <span className="text-xs text-on-muted">
                {t("cost.per_servings", { count: data.servings })}
              </span>
            </div>

            <p className="text-xs text-on-secondary">
              {t("cost.coverage", {
                pct: Math.round(data.cost_coverage * 100),
              })}
              {data.mixed_currencies && (
                <span className="ml-2 text-amber-600">
                  · {t("cost.mixed_currencies")}
                </span>
              )}
            </p>

            {data.missing_cost_ingredients.length > 0 && (
              <p className="text-xs text-on-muted">
                {t("cost.missing_prefix")}{" "}
                {data.missing_cost_ingredients.join(", ")}
              </p>
            )}

            <div className="divide-y divide-border border border-border rounded-xl overflow-hidden text-xs max-md:rounded-none max-md:border-x-0 max-md:border-b-0">
              {data.ingredients.map((ing) => (
                <div
                  key={ing.ingredient_name}
                  className="flex items-center justify-between px-3 py-2 max-md:gap-3 max-md:px-0"
                >
                  <span className="text-on-secondary">
                    {ing.ingredient_name}
                  </span>
                  {ing.estimated_cost != null ? (
                    <span className="font-medium text-on">
                      {formatMoney(ing.estimated_cost, ing.currency ?? "")}
                    </span>
                  ) : (
                    <span className="text-on-muted">—</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </>
    </CollapsibleDetailSection>
  );
}
