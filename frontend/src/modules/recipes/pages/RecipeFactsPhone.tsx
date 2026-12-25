import type { ReactNode } from "react";
import { Edit2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { FieldRow, RecordFrame, StatStrip, type StatItem } from "@/module-sdk";
import type { Recipe } from "@/modules/recipes/types/core";
import type { RecipeCost } from "@/modules/recipes/types/nutrition";
import { formatMoney, formatNumberLocale } from "@/utils/formatters";

interface RecipeFactsPhoneProps {
  recipe: Recipe;
  nutritionCalories?: number;
  cost?: RecipeCost;
  currency?: string;
  canWrite: boolean;
  /** The photo, or the row that adds one. */
  photo: ReactNode;
  onEditRequest: () => void;
  tagInput: string;
  onTagInputChange: (value: string) => void;
  onAddTag: (tag: string) => void;
}

/** The figures that decide whether to cook it: calories and cost. */
function useFigures({
  nutritionCalories,
  cost,
  currency,
}: Pick<RecipeFactsPhoneProps, "nutritionCalories" | "cost" | "currency">) {
  const { t } = useTranslation("recipes");
  const figures: StatItem[] = [];
  if (nutritionCalories) {
    figures.push({
      key: "calories",
      label: t("nutrition.calories"),
      value: `${formatNumberLocale(nutritionCalories, 0)} kcal`,
      note: t("nutrition.per_serving"),
    });
  }
  if (cost?.estimated_cost != null) {
    const coverage = Math.round((cost.cost_coverage ?? 0) * 100);
    figures.push({
      key: "cost",
      label: t("cost.title"),
      value: formatMoney(cost.estimated_cost, cost.currency ?? currency),
      note: [
        cost.servings != null &&
          t("cost.per_servings", { count: cost.servings }),
        coverage < 100 && t("cost.coverage", { pct: coverage }),
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  return figures;
}

/** What a recipe says about itself on a phone: photo, figures, then rows. */
export function RecipeFactsPhone({
  recipe,
  nutritionCalories,
  cost,
  currency,
  canWrite,
  photo,
  onEditRequest,
  tagInput,
  onTagInputChange,
  onAddTag,
}: RecipeFactsPhoneProps) {
  const { t } = useTranslation("recipes");
  const figures = useFigures({ nutritionCalories, cost, currency });
  const allergens = recipe.allergens ?? [];
  const tags = recipe.tags ?? [];

  return (
    <div className="space-y-4">
      {recipe.image_url && (
        <div className="overflow-hidden rounded-xl border border-border bg-surface-card">
          {photo}
        </div>
      )}
      {figures.length > 0 && <StatStrip items={figures} />}
      <RecordFrame data-testid="recipe-facts">
        <dl className="divide-y divide-border">
          <FieldRow label={t("form.servings")}>{recipe.servings}</FieldRow>
          {recipe.prep_time_minutes ? (
            <FieldRow label={t("form.prep_time")}>
              {recipe.prep_time_minutes}
            </FieldRow>
          ) : null}
          <FieldRow
            label={t("allergens.title")}
            note={
              allergens.length > 0
                ? t("allergens.note")
                : t("allergens.none_marked")
            }
          >
            {allergens.length > 0 ? (
              <span className="flex flex-wrap gap-1.5">
                {allergens.map((key) => (
                  <Badge key={key} variant="warning">
                    {t(`allergens.${key}`)}
                  </Badge>
                ))}
              </span>
            ) : (
              "—"
            )}
          </FieldRow>
          {(tags.length > 0 || canWrite) && (
            <FieldRow label={t("tags_manager.title")}>
              <span className="flex flex-wrap items-center gap-1.5">
                {tags.map((tag) => (
                  <Badge key={tag} variant="outline">
                    {tag}
                  </Badge>
                ))}
                {canWrite && tags.length > 0 && (
                  <Button
                    size="iconSm"
                    variant="ghost"
                    onClick={onEditRequest}
                    aria-label={t("a11y.editTags")}
                    title={t("a11y.editTags")}
                  >
                    <Edit2 size={16} />
                  </Button>
                )}
                {canWrite && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onAddTag(tagInput);
                    }}
                  >
                    <Input
                      type="text"
                      wrapperClassName="w-32"
                      value={tagInput}
                      onChange={(e) => onTagInputChange(e.target.value)}
                      aria-label={t("tags_manager.add_placeholder")}
                      placeholder={t("tags_manager.add_placeholder")}
                    />
                  </form>
                )}
              </span>
            </FieldRow>
          )}
        </dl>
        {!recipe.image_url && photo}
      </RecordFrame>
    </div>
  );
}
