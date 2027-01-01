import type { ReactNode } from "react";
import {
  ChefHat,
  Clock,
  Flame,
  Edit2,
  AlertTriangle,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import type { Recipe } from "@/modules/recipes/types/core";
import type { RecipeCost } from "@/modules/recipes/types/nutrition";
import { formatMoney, formatNumberLocale } from "@/utils/formatters";
import { RecordFrame, useRecordOnPhone } from "@/module-sdk";
import { webLinkOrNull } from "@/lib/utils";
import { RecipeCover } from "./RecipeCover";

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
  /** The buttons that stand under the recipe's facts. */
  actions?: ReactNode;
  t: (key: string, options?: Record<string, unknown>) => string;
}

interface RecipeCostEstimateProps {
  cost?: RecipeCost;
  /** Fallback when the cost payload names no currency (the org's own). */
  currency?: string;
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * The header's cost figure with what it is: the estimate for the whole recipe,
 * and how much of it carries a price. A bare amount could be the whole recipe,
 * one portion, or only the priced ingredients.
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
        {/* No fallback currency: formatMoney renders "0.00 ?" when it is
            unknown. */}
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

/** Where the recipe came from. Older rows may hold anything in `source_url`,
 * so a non-web value renders as text instead of a link. */
function RecipeSource({ url, t }: { url: string; t: (key: string) => string }) {
  const href = webLinkOrNull(url);
  if (!href) {
    return (
      <span className="text-on-muted">{t("recipes:recipe.source_url")}</span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-medium text-on-primary hover:underline"
    >
      {t("recipes:recipe.source_url")}
      <ExternalLink size={11} />
    </a>
  );
}

/** What a recipe says about itself: photo, figures, allergens and tags. */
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
  actions,
  t,
}: RecipeHeroCardProps) {
  const isPhone = useRecordOnPhone();
  const allergenBadges = recipe.allergens?.map((key) => (
    <Badge key={key} variant="warning">
      {t(`recipes:allergens.${key}`)}
    </Badge>
  ));
  const content = (
    <>
      <RecipeCover
        asRow={isPhone}
        recipe={recipe}
        canWrite={canWrite}
        uploading={uploadImageMutation.isPending}
        deleting={deleteImageMutation.isPending}
        onUpload={onImageUpload}
        onDelete={onDeleteImage}
      />
      <div className={isPhone ? "py-4" : "p-5"}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-secondary">
          {nutritionCalories != null && nutritionCalories > 0 && (
            <span className="flex items-center gap-1">
              <Flame size={12} className="text-amber-500" />
              <span className="font-medium text-on-secondary">
                {/* A batch's calories run to seven digits, which need the
                    reader's separators. */}
                {formatNumberLocale(nutritionCalories, 0)}
              </span>
              kcal {t("recipes:recipe.per_serving")}
            </span>
          )}
          <RecipeCostEstimate cost={cost} currency={currency} t={t} />
          {recipe.source_url && <RecipeSource url={recipe.source_url} t={t} />}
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

        {/* The union of the ingredients' allergens (EU 1169/2011). The caveat
            is tinted with them: a short or empty list is not a clean one. */}
        <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2.5 text-on-warning">
          {recipe.allergens && recipe.allergens.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              <span className="text-xs font-medium uppercase tracking-wide shrink-0">
                {t("recipes:allergens.title")}:
              </span>
              {allergenBadges}
            </div>
          )}
          <div className="flex items-start gap-2 text-sm font-medium">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden />
            <p>
              {recipe.allergens && recipe.allergens.length > 0
                ? t("recipes:allergens.note")
                : t("recipes:allergens.none_marked")}
            </p>
          </div>
        </div>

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
                  className="w-full text-xs border-dashed rounded-full px-2.5 py-0.5 h-auto min-h-control-sm md:min-h-0 bg-transparent focus:border-ring placeholder:text-on-muted"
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
                // `focus-within`, not `focus`: the box is a div, so the field
                // widens when the input inside it takes focus.
                wrapperClassName="w-32 focus-within:w-44 transition-[width]"
                type="text"
                value={tagInput}
                onChange={(e) => onTagInputChange(e.target.value)}
                aria-label={t("recipes:tags_manager.add_placeholder")}
                placeholder={t("recipes:tags_manager.add_placeholder")}
                className="text-xs border-dashed rounded-full px-2.5 py-1 h-auto min-h-control-sm md:min-h-0 bg-transparent focus:border-ring placeholder:text-on-muted"
              />
            </form>
          </div>
        ) : null}

        {actions}
      </div>
    </>
  );

  if (isPhone) {
    return <RecordFrame data-testid="recipe-facts">{content}</RecordFrame>;
  }
  return <Card className="p-0 overflow-hidden shadow-sm">{content}</Card>;
}
