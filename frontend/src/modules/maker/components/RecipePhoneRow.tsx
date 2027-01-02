import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { useCanManage } from "@/hooks/useCanWrite";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { PhoneListRow } from "@/module-sdk";
import { useUnitPrice } from "@/hooks/useMoney";
import { RecipeUnitCost } from "@/modules/maker/components/RecipeUnitCost";
import { usePerUnit } from "@/modules/maker/hooks/usePerUnit";
import { resultTerms } from "@/modules/maker/hooks/useResultTerms";
import { useMakerRecipeAvailability } from "@/modules/maker/hooks/useRecipes";
import { availabilityCounts } from "@/modules/maker/lib/availabilityCounts";
import { productUnderName } from "@/modules/maker/lib/productUnderName";
import type { RecipeCatalogItem } from "@/modules/maker/types/maker";

interface RecipePhoneRowProps {
  recipe: RecipeCatalogItem;
  /** The product has another recipe too, so the main one is marked. */
  showMain: boolean;
  onProduce?: (recipe: RecipeCatalogItem) => void;
}

/**
 * One recipe of the catalog on a phone. How its cost and result came about, and
 * its past batches, are on the recipe's page.
 */
export function RecipePhoneRow({
  recipe,
  showMain,
  onProduce,
}: RecipePhoneRowProps) {
  const { t } = useTranslation("maker");
  const facts = [
    productUnderName(recipe),
    Number(recipe.stock_qty) > 0
      ? t("catalog.inStock", {
          qty: formatQuantityLocalized(
            t,
            recipe.stock_qty,
            recipe.stock_uom_symbol,
          ),
        })
      : null,
  ].filter(Boolean);

  return (
    <PhoneListRow
      data-testid="maker-recipe-card"
      title={recipe.name}
      to={`/maker/recipes/${recipe.id}`}
      badges={
        showMain && recipe.is_default ? (
          <span className="rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">
            {t("catalog.default")}
          </span>
        ) : undefined
      }
      leading={
        recipe.output_template_image_url ? (
          <img
            src={recipe.output_template_image_url}
            alt=""
            loading="lazy"
            className="h-10 w-10 shrink-0 self-center rounded-lg border border-border object-cover"
          />
        ) : undefined
      }
      footer={<MoneyLine recipe={recipe} />}
      action={<RowAction recipe={recipe} onProduce={onProduce} />}
    >
      <div className="mt-0.5 space-y-0.5 text-xs text-on-muted">
        {facts.length > 0 && <p className="break-words">{facts.join(" · ")}</p>}
        {recipe.ingredient_count > 0 && <IngredientsLine recipe={recipe} />}
      </div>
    </PhoneListRow>
  );
}

/** What one unit costs and leaves, for a recipe with either figure. */
function MoneyLine({ recipe }: { recipe: RecipeCatalogItem }) {
  const { t } = useTranslation("maker");
  const unitPrice = useUnitPrice();
  const perUnit = usePerUnit();
  if (recipe.unit_cost == null && recipe.estimated_unit_cost == null) {
    return null;
  }
  const term = resultTerms(t, recipe.reference_direction, "lastBatch");
  return (
    <p
      className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-on-muted"
      data-testid="maker-recipe-row-money"
    >
      <RecipeUnitCost recipe={recipe} layout="brief" />
      {recipe.result != null && (
        <span className="min-w-0">
          {term.label}:{" "}
          <span
            className={cn(
              "font-medium tabular-nums",
              Number(recipe.result) < 0 ? "text-on-danger" : "text-on-success",
            )}
          >
            {perUnit(unitPrice(recipe.result), recipe.stock_uom_symbol)}
          </span>
        </span>
      )}
    </p>
  );
}

/** Whether the ingredients at hand make a batch, and how many. */
function IngredientsLine({ recipe }: { recipe: RecipeCatalogItem }) {
  const { t } = useTranslation("maker");
  const { data, isError } = useMakerRecipeAvailability(recipe.id, "1");
  const counts = data && availabilityCounts(data);
  if (isError || !counts || counts.total === 0) {
    return (
      <p>{t("catalog.ingredientCount", { count: recipe.ingredient_count })}</p>
    );
  }
  const { total, short, unknown, inStock, maxBatches } = counts;
  if (unknown > 0) {
    return (
      <p className="text-on-warning" data-testid="availability-badge-unknown">
        {t("availability.unknown", { count: unknown })}
      </p>
    );
  }
  const ok = short === 0;
  return (
    <p
      className={cn("break-words", ok ? "text-accent-700" : "text-on-warning")}
      data-testid={ok ? "availability-badge-ok" : "availability-badge-short"}
    >
      {ok
        ? t("catalog.ingredientsEnough", {
            available: inStock,
            total,
            count: maxBatches ?? 1,
          })
        : t("catalog.ingredientsShort", { available: inStock, total })}
    </p>
  );
}

/**
 * Making a batch or, for a recipe with no ingredients, adding them where the
 * account may.
 */
function RowAction({
  recipe,
  onProduce,
}: Pick<RecipePhoneRowProps, "recipe" | "onProduce">) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const canManage = useCanManage("maker");
  if (recipe.ingredient_count > 0) {
    return onProduce ? (
      <Button
        size="sm"
        variant="outline"
        onClick={() => onProduce(recipe)}
        aria-label={t("catalog.produceNamed", { name: recipe.name })}
      >
        {t("catalog.produce")}
      </Button>
    ) : null;
  }
  return canManage ? (
    <Button
      size="sm"
      variant="outline"
      onClick={() => navigate(`/maker/recipes/${recipe.id}`)}
      aria-label={t("catalog.addIngredientsNamed", { name: recipe.name })}
      data-testid="maker-recipe-card-add-ingredients"
    >
      {t("catalog.addIngredients")}
    </Button>
  ) : null;
}
