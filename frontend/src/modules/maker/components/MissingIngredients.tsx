import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Link2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatQuantityLocale } from "@/utils/formatters";
import { RecipeIngredientForm } from "@/modules/maker/components/RecipeIngredientForm";
import { useRemoveMissingIngredient } from "@/modules/maker/hooks/useRecipes";
import type {
  MakerRecipe,
  MissingIngredient,
} from "@/modules/maker/types/maker";

interface MissingIngredientsProps {
  recipe: MakerRecipe;
  /** May this account write the recipe (maker:manage)? */
  canManage: boolean;
  /** Shown in a sheet: the link form keeps one column in a wide window too. */
  stacked?: boolean;
  /** One of them was linked or removed. */
  onAnswered?: () => void;
}

/**
 * The ingredients the recipe names but has no line for, each with the two
 * ways to answer it: link it to a product, or remove it.
 */
export function MissingIngredients({
  recipe,
  canManage,
  stacked,
  onAnswered,
}: MissingIngredientsProps) {
  const { t } = useTranslation("maker");
  const remove = useRemoveMissingIngredient();
  const [linking, setLinking] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<MissingIngredient | null>(
    null,
  );
  const missing = recipe.missing_ingredients ?? [];
  if (missing.length === 0) return null;

  function confirmRemove() {
    if (!pendingRemove) return;
    remove.mutate(
      { recipeId: recipe.id, missingId: pendingRemove.id },
      {
        onSuccess: () => {
          toast.success(t("composition.ingredientRemoved"));
          onAnswered?.();
        },
        onError: (err) => {
          toast.error(
            extractApiError(err, t("composition.errors.removeIngredient")),
          );
        },
      },
    );
    setPendingRemove(null);
  }

  return (
    <Card
      className="p-4 space-y-3 bg-amber-50 border-amber-100"
      data-testid="maker-missing-ingredients"
    >
      <div className="flex items-start gap-2 text-on-warning">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
        <div>
          <h3 className="text-sm font-semibold">
            {t("composition.missing.title")}
          </h3>
          <p className="text-sm">{t("composition.missing.explanation")}</p>
        </div>
      </div>
      <ul className="space-y-2">
        {missing.map((ingredient) => (
          <li
            key={ingredient.id}
            className="rounded-lg border border-border/60 bg-surface-card px-3 py-2 space-y-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1 min-w-[7rem] break-words text-sm text-on">
                {ingredient.name}
              </span>
              <span className="text-sm font-medium text-on">
                {ingredient.unit
                  ? formatQuantityLocalized(
                      t,
                      ingredient.quantity,
                      ingredient.unit,
                    )
                  : formatQuantityLocale(ingredient.quantity, 4)}
              </span>
              {canManage && (
                <div className="ml-auto flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<Link2 size={14} />}
                    aria-expanded={linking === ingredient.id}
                    aria-label={`${linking === ingredient.id ? t("common:actions.cancel") : t("composition.missing.link")}: ${ingredient.name}`}
                    onClick={() =>
                      setLinking(
                        linking === ingredient.id ? null : ingredient.id,
                      )
                    }
                    data-testid="maker-missing-link"
                  >
                    {linking === ingredient.id
                      ? t("common:actions.cancel")
                      : t("composition.missing.link")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPendingRemove(ingredient)}
                    aria-label={`${t("composition.removeIngredient")}: ${ingredient.name}`}
                    data-testid="maker-missing-remove"
                    className="min-w-11 md:min-w-0"
                  >
                    <Trash2 size={14} className="text-on-danger" />
                  </Button>
                </div>
              )}
            </div>
            {linking === ingredient.id && (
              <RecipeIngredientForm
                recipeId={recipe.id}
                outputTemplateId={recipe.output_template_id}
                missing={ingredient}
                stacked={stacked}
                onDone={() => {
                  setLinking(null);
                  onAnswered?.();
                }}
              />
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={pendingRemove !== null}
        title={t("composition.removeConfirm.title")}
        message={t("composition.removeConfirm.description", {
          name: pendingRemove?.name ?? "",
        })}
        variant="danger"
        confirmLabel={t("composition.removeIngredient")}
        onConfirm={confirmRemove}
        onCancel={() => setPendingRemove(null)}
      />
    </Card>
  );
}
