import { useTranslation } from "react-i18next";
import { FlaskConical, Package } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useCanManage } from "@/hooks/useCanWrite";
import { formatUnitPrice } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import type { RecipeCatalogItem } from "@/modules/maker/types/maker";
import { formatDate } from "@/utils/helpers";
import { AvailabilityBadge } from "@/modules/maker/components/AvailabilityBadge";
import { RecipeUnitCost } from "@/modules/maker/components/RecipeUnitCost";
import { usePerUnit } from "@/modules/maker/hooks/usePerUnit";
import { resultTerms } from "@/modules/maker/hooks/useResultTerms";
import { productUnderName } from "@/modules/maker/lib/productUnderName";

interface RecipeCardProps {
  recipe: RecipeCatalogItem;
  onProduce?: (recipe: RecipeCatalogItem) => void;
  /** The product has another recipe too, so the main one is marked. */
  showMain?: boolean;
}

export function RecipeCard({
  recipe,
  onProduce,
  showMain = false,
}: RecipeCardProps) {
  const { t, i18n } = useTranslation("maker");
  const navigate = useNavigate();
  const currency = useOrganizationCurrency();
  const perUnit = usePerUnit();
  // Adding ingredients writes the formula, which is the manager's.
  const canManage = useCanManage("maker");

  const hasStock = recipe.stock_qty !== null && Number(recipe.stock_qty) > 0;
  const hasIngredients = recipe.ingredient_count > 0;
  const product = productUnderName(recipe);

  // The result per unit of output.
  const result =
    recipe.result !== null && !Number.isNaN(Number(recipe.result))
      ? Number(recipe.result)
      : null;
  const resultTerm = resultTerms(t, recipe.reference_direction, "lastBatch");

  return (
    <Card
      className="p-4 flex flex-col gap-3 hover:border-accent transition-colors"
      data-testid="maker-recipe-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {recipe.output_template_image_url ? (
            <img
              src={recipe.output_template_image_url}
              alt=""
              className="flex-shrink-0 w-10 h-10 rounded-lg object-cover"
            />
          ) : (
            <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center">
              <FlaskConical size={20} className="text-accent" />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-on break-words">
              {/* A link, so the title is reachable by keyboard and opens in a
                  tab. */}
              <Link
                to={`/maker/recipes/${recipe.id}`}
                className="inline-block max-w-full break-words py-1 align-bottom hover:text-accent focus-visible:text-accent"
              >
                {recipe.name}
              </Link>
            </h2>
            {product && (
              <p className="text-xs text-on-muted break-words">{product}</p>
            )}
          </div>
        </div>
        {showMain && recipe.is_default && (
          <span className="text-[10px] font-medium text-accent bg-accent/10 px-2 py-0.5 rounded-full">
            {t("catalog.default")}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="flex items-center gap-1.5 text-on-muted">
          <Package size={14} />
          <span>
            {t("catalog.ingredientCount", {
              count: recipe.ingredient_count,
              defaultValue: `${recipe.ingredient_count} ingredients`,
            })}
          </span>
        </div>
        {/* A row of its own: in half a card the label breaks into a column
            beside the ingredient count. */}
        <div className="col-span-2">
          <RecipeUnitCost recipe={recipe} />
        </div>
        {hasStock && (
          <div className="text-on-muted">
            {t("catalog.stock")}:{" "}
            <span className="text-on font-medium tabular-nums whitespace-nowrap">
              {formatQuantityLocalized(
                t,
                recipe.stock_qty,
                recipe.stock_uom_symbol,
              )}
            </span>
          </div>
        )}
        {recipe.last_produced_at && (
          <div className="col-start-2 text-right text-on-muted text-xs">
            {t("catalog.lastProduced")}: {formatDate(recipe.last_produced_at)}
          </div>
        )}
      </div>

      {hasIngredients && <AvailabilityBadge recipeId={recipe.id} />}

      {result !== null && (
        <div
          data-testid="maker-recipe-card-result"
          className={[
            "flex items-center justify-between gap-2 text-sm rounded-lg px-2.5 py-1.5",
            result >= 0
              ? "bg-accent-50 text-accent-700"
              : "bg-red-50 text-red-600",
          ].join(" ")}
        >
          <span className="min-w-0">
            <span className="block font-medium">{resultTerm.label}</span>
            <span className="block text-xs">{resultTerm.definition}</span>
          </span>
          <span className="font-medium tabular-nums shrink-0">
            {/* A margin or saving per unit is a rate like the cost: 0.0093 a
                gram is not 0.01. */}
            {perUnit(
              formatUnitPrice(result, currency, i18n.language),
              recipe.stock_uom_symbol,
            )}
          </span>
        </div>
      )}

      {/* Outline, not filled: §11.4 gives a screen one primary CTA, and the
          header has it ("New formula"). */}
      <div className="flex gap-2 mt-auto pt-2">
        {/* The server refuses to produce from a formula with no ingredients, so
            the card offers to add them instead. That is the manager's edit: a
            member gets the details. Without `onProduce` (an account that may
            not create a run) it offers neither. */}
        {hasIngredients && onProduce ? (
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            onClick={() => onProduce(recipe)}
          >
            {t("catalog.produce")}
          </Button>
        ) : !hasIngredients && canManage ? (
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            onClick={() => navigate(`/maker/recipes/${recipe.id}`)}
            data-testid="maker-recipe-card-add-ingredients"
          >
            {t("catalog.addIngredients")}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => navigate(`/maker/recipes/${recipe.id}`)}
        >
          {t("catalog.details")}
        </Button>
      </div>
    </Card>
  );
}
