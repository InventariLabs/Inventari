import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { QueryFailure } from "@/components/ui/QueryResult";
import { MissingIngredients } from "@/modules/maker/components/MissingIngredients";
import { useMakerRecipe } from "@/modules/maker/hooks/useRecipes";

interface CookForStockReviewProps {
  recipeId: string;
  submitting: boolean;
  onAnswered: () => void;
  onCancel: () => void;
  onContinue: () => void;
}

/**
 * What the new production recipe could not carry, shown before the batch is
 * planned from it.
 */
export function CookForStockReview({
  recipeId,
  submitting,
  onAnswered,
  onCancel,
  onContinue,
}: CookForStockReviewProps) {
  // The sheet speaks in the recipe page's words (see CookForStockModal).
  const { t } = useTranslation("recipes");
  const { data: recipe, isError, error, refetch } = useMakerRecipe(recipeId);
  return (
    <div className="space-y-4" data-testid="cook-for-stock-review">
      <p className="text-sm text-on-secondary">
        {t("cookForStock.missingIntro")}
      </p>
      {isError && <QueryFailure error={error} onRetry={() => void refetch()} />}
      {recipe && (
        <MissingIngredients
          recipe={recipe}
          canManage
          stacked
          onAnswered={onAnswered}
        />
      )}
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="ghost" onClick={onCancel}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          onClick={onContinue}
          disabled={!recipe || submitting}
          data-testid="cook-for-stock-continue"
        >
          {submitting ? t("cookForStock.submitting") : t("cookForStock.submit")}
        </Button>
      </div>
    </div>
  );
}
