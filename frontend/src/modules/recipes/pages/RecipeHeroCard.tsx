import { ChefHat, Clock, Flame, Edit2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import type { Recipe } from "@/modules/recipes/types/core";
import type { RecipeCost } from "@/modules/recipes/types/nutrition";
import { formatMoney, formatNumberLocale } from "@/utils/formatters";
import { useRecordOnPhone } from "@/module-sdk";
import { RecipeCover } from "./RecipeCover";
import { RecipeFactsPhone } from "./RecipeFactsPhone";

interface RecipeHeroCardProps {
  recipe: Recipe;
  nutritionCalories?: number;
  /** The cost payload; the card states what its total covers. */
  cost?: RecipeCost;
  currency?: string;
  uploadImageMutation: { isPending: boolean };
  deleteImageMutation: { isPending: boolean };
  onImageUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onDeleteImage: () => void;
  onEditRequest: () => void;
  tagInput: string;
  onTagInputChange: (v: string) => void;
  onAddTag: (tag: string) => void;
  /** Whether to offer the cover photo controls and the tag field. */
  canWrite?: boolean;
  t: (key: string, options?: Record<string, unknown>) => string;
}

interface RecipeCostEstimateProps {
  cost?: RecipeCost;
  /** Fallback when the cost payload names no currency (the org's own). */
  currency?: string;
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * The header's cost figure with what it is: the estimate for the whole
 * recipe, and how much of it carries a price. A bare amount leaves the reader
 * guessing between the whole recipe, one portion, and the priced ingredients
 * only.
 */
function RecipeCostEstimate({ cost, currency, t }: RecipeCostEstimateProps) {
  const estimatedCost = cost?.estimated_cost;
  if (estimatedCost == null) return null;
  const coverage = Math.round((cost?.cost_coverage ?? 0) * 100);
  const servings = cost?.servings;
  return (
    <span className="flex flex-wrap items-center gap-x-1 text-on-secondary">
      <span className="text-on-muted">{t("recipes:cost.recipe_estimate")}</span>
      <span className="font-medium text-on-secondary">
        {/* No "PLN" fallback: an organization on USD was shown zlotys on
            this card. formatMoney renders "0.00 ?" when the currency is
            unknown, which is honest. */}
        {formatMoney(estimatedCost, cost?.currency ?? currency)}
      </span>
      {servings != null && (
        <span className="text-on-muted">
          {t("recipes:cost.per_servings", { count: servings })}
        </span>
      )}
      {coverage < 100 && (
        <span className="text-on-muted">
          · {t("recipes:cost.coverage", { pct: coverage })}
        </span>
      )}
    </span>
  );
}

export function RecipeHeroCard({
  recipe,
  nutritionCalories,
  cost,
  currency,
  uploadImageMutation,
  deleteImageMutation,
  onImageUpload,
  onDeleteImage,
  onEditRequest,
  tagInput,
  onTagInputChange,
  onAddTag,
  canWrite = true,
  t,
}: RecipeHeroCardProps) {
  const isPhone = useRecordOnPhone();
  const allergenBadges = recipe.allergens?.map((key) => (
    <Badge key={key} variant="warning">
      {t(`recipes:allergens.${key}`)}
    </Badge>
  ));
  if (isPhone) {
    return (
      <RecipeFactsPhone
        recipe={recipe}
        nutritionCalories={nutritionCalories}
        cost={cost}
        currency={currency}
        canWrite={canWrite}
        photo={
          <RecipeCover
            asRow
            recipe={recipe}
            canWrite={canWrite}
            uploading={uploadImageMutation.isPending}
            deleting={deleteImageMutation.isPending}
            onUpload={onImageUpload}
            onDelete={onDeleteImage}
          />
        }
        allergenBadges={allergenBadges}
        onEditRequest={onEditRequest}
        tagInput={tagInput}
        onTagInputChange={onTagInputChange}
        onAddTag={onAddTag}
      />
    );
  }

  return (
    <Card className="p-0 overflow-hidden shadow-sm">
      <RecipeCover
        recipe={recipe}
        canWrite={canWrite}
        uploading={uploadImageMutation.isPending}
        deleting={deleteImageMutation.isPending}
        onUpload={onImageUpload}
        onDelete={onDeleteImage}
      />
      <div className="p-5">
        <div className="flex items-center gap-3 text-xs text-on-secondary">
          {nutritionCalories != null && nutritionCalories > 0 && (
            <span className="flex items-center gap-1">
              <Flame size={12} className="text-amber-500" />
              <span className="font-medium text-on-secondary">
                {/* A batch's calories run to seven digits; `Math.round`
                    printed them without a separator in any language. */}
                {formatNumberLocale(nutritionCalories, 0)}
              </span>
              kcal {t("recipes:recipe.per_serving")}
            </span>
          )}
          <RecipeCostEstimate cost={cost} currency={currency} t={t} />
        </div>

        <div className="flex flex-wrap gap-2 mt-3">
          <div className="flex items-center gap-1 text-sm text-on-secondary">
            <ChefHat size={14} className="text-on-muted" />
            {t("recipes:recipe.servings", { count: recipe.servings })}
          </div>
          {recipe.prep_time_minutes && (
            <div className="flex items-center gap-1 text-sm text-on-secondary">
              <Clock size={14} className="text-on-muted" />
              {t("recipes:recipe.prep_time", {
                minutes: recipe.prep_time_minutes,
              })}
            </div>
          )}
        </div>

        {/* Allergens (EU 1169/2011) — union of ingredient allergens */}
        {recipe.allergens && recipe.allergens.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 mt-3">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 uppercase tracking-wide shrink-0">
              <AlertTriangle size={11} className="text-amber-600" />
              {t("recipes:allergens.title")}:
            </span>
            {allergenBadges}
            <p className="basis-full text-xs text-on-muted">
              {t("recipes:allergens.note")}
            </p>
          </div>
        ) : (
          <p className="mt-3 text-xs text-on-muted">
            {t("recipes:allergens.none_marked")}
          </p>
        )}

        {recipe.tags?.length ? (
          <div className="flex flex-wrap gap-1.5 items-center mt-3">
            {recipe.tags.map((tag) => (
              <Badge key={tag} variant="outline">
                {tag}
              </Badge>
            ))}
            {canWrite && (
              <Button
                size="iconSm"
                variant="ghost"
                onClick={onEditRequest}
                aria-label={t("recipes:a11y.editTags")}
                title={t("recipes:a11y.editTags")}
                className="rounded-full"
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
                className="inline-flex flex-1 min-w-40"
              >
                <Input
                  type="text"
                  aria-label={t("recipes:tags_manager.add_placeholder", {
                    defaultValue: "+",
                  })}
                  value={tagInput}
                  onChange={(e) => onTagInputChange(e.target.value)}
                  placeholder={t("recipes:tags_manager.add_placeholder", {
                    defaultValue: "+",
                  })}
                  className="w-full text-xs border-dashed rounded-full px-2.5 py-0.5 h-auto min-h-control-sm md:min-h-0 bg-transparent focus:border-primary-300 placeholder:text-on-muted"
                />
              </form>
            )}
          </div>
        ) : canWrite ? (
          <div className="mt-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onAddTag(tagInput);
              }}
              className="inline-flex"
            >
              <Input
                // `focus-within`, not `focus`: the box is a div and never
                // takes focus itself, so the field widens when the input
                // inside it does.
                wrapperClassName="w-32 focus-within:w-44 transition-[width]"
                type="text"
                value={tagInput}
                onChange={(e) => onTagInputChange(e.target.value)}
                aria-label={t("recipes:tags_manager.add_placeholder")}
                placeholder={t("recipes:tags_manager.add_placeholder")}
                className="text-xs border-dashed rounded-full px-2.5 py-1 h-auto min-h-control-sm md:min-h-0 bg-transparent focus:border-primary-300 placeholder:text-on-muted"
              />
            </form>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
