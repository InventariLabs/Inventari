import { Star } from "lucide-react";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { PhoneListRow } from "@/module-sdk";
import {
  StockCoverage,
  toneForCoverage,
} from "@/modules/shared/components/StockCoverage";
import type { RecipeList } from "@/modules/recipes/types/core";

interface RecipePhoneRowProps {
  recipe: RecipeList;
  canWrite: boolean;
  selectionMode: boolean;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onToggleFavorite: (recipe: RecipeList) => void;
  t: TFunction;
}

/**
 * One recipe of the book on a phone: how many it feeds, how long it takes and
 * how much of it is on the shelf. Its tags, description and the other actions
 * are on its page.
 */
export function RecipePhoneRow({
  recipe,
  canWrite,
  selectionMode,
  selected,
  onToggleSelect,
  onToggleFavorite,
  t,
}: RecipePhoneRowProps) {
  const star = (
    <Star
      size={16}
      aria-hidden="true"
      className={cn(
        recipe.is_favorite ? "fill-amber-500 text-amber-500" : "text-on-muted",
      )}
    />
  );
  return (
    <PhoneListRow
      data-testid="recipe-card"
      title={recipe.name}
      to={`/recipes/${recipe.id}`}
      selection={
        selectionMode
          ? {
              checked: selected,
              onChange: () => onToggleSelect(recipe.id),
              label: selected
                ? t("recipes:bulk.deselect_for", { name: recipe.name })
                : t("recipes:bulk.select_for", { name: recipe.name }),
            }
          : undefined
      }
      leading={
        recipe.image_url ? (
          <img
            src={recipe.image_url}
            alt=""
            loading="lazy"
            className="h-10 w-10 shrink-0 self-center rounded-lg border border-border object-cover"
          />
        ) : undefined
      }
      action={
        selectionMode ? undefined : canWrite ? (
          <Button
            onClick={() => onToggleFavorite(recipe)}
            variant="ghost"
            size="icon"
            aria-label={t("common:a11y.favorite")}
            aria-pressed={recipe.is_favorite}
            className="-mr-2"
          >
            {star}
          </Button>
        ) : recipe.is_favorite ? (
          // A reader cannot set it, and is told which recipes are marked.
          <span role="img" aria-label={t("common:a11y.favorite")}>
            {star}
          </span>
        ) : undefined
      }
    >
      <div className="mt-0.5 space-y-0.5 text-xs text-on-muted">
        <p className="break-words">
          {t("recipes:card.servings", { count: recipe.servings })}
          {recipe.prep_time_minutes
            ? ` · ${t("recipes:recipe.prep_time", { minutes: recipe.prep_time_minutes })}`
            : null}
          {recipe.ingredients_total > 0 && (
            <>
              {" · "}
              <Coverage recipe={recipe} />
            </>
          )}
        </p>
        {/* The ratio leaves these out: they are on the shelf in a measure the
            recipe's own cannot be compared with. */}
        {recipe.incomparable_names.length > 0 && (
          <p
            className="break-words text-on-warning"
            data-testid="recipe-incomparable"
          >
            {t("recipes:card.incomparable", {
              names: recipe.incomparable_names.join(", "),
            })}
          </p>
        )}
      </div>
    </PhoneListRow>
  );
}

const COVERAGE_TEXT = {
  ok: "text-on-success",
  partial: "text-on-warning",
  none: "text-on-danger",
} as const;

function Coverage({ recipe }: { recipe: RecipeList }) {
  const tone = toneForCoverage(
    recipe.ingredients_available,
    recipe.ingredients_total,
  );
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap align-bottom",
        COVERAGE_TEXT[tone],
      )}
    >
      <StockCoverage
        available={recipe.ingredients_available}
        total={recipe.ingredients_total}
        tone={tone}
      />
    </span>
  );
}
