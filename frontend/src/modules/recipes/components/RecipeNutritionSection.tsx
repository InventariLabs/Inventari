import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { useRecipeNutrition } from "../hooks/useRecipes";
import NutritionCard, { NUTRITION_COMPLETE_COVERAGE } from "./NutritionCard";
import { formatNumberLocale } from "@/utils/formatters";
import { Button } from "@/components/ui/Button";
import { CollapsibleDetailSection } from "./CollapsibleDetailSection";

interface RecipeNutritionSectionProps {
  recipeId: string;
  activeServings: number;
  /**
   * Opens the recipe editor, where missing per-ingredient data can be filled
   * in.
   */
  onEditRecipe?: () => void;
}

export default function RecipeNutritionSection({
  recipeId,
  activeServings,
  onEditRecipe,
}: RecipeNutritionSectionProps) {
  const { t } = useTranslation("recipes");
  const [showNutrition, setShowNutrition] = useState(false);

  // The page asks for the same figures, so the answer is shared.
  const nutritionQuery = useRecipeNutrition(recipeId, activeServings);
  const data = nutritionQuery.data;
  // A portion's calories counted from too few ingredients would mislead.
  const calories =
    data && data.coverage >= NUTRITION_COMPLETE_COVERAGE
      ? data.per_serving.calories_kcal
      : null;
  const hint =
    calories != null && calories > 0
      ? t("nutrition.kcal_per_serving", {
          kcal: formatNumberLocale(calories, 0),
        })
      : undefined;

  return (
    <CollapsibleDetailSection
      title={t("nutrition.title")}
      hint={hint}
      open={showNutrition}
      onToggle={() => setShowNutrition((v) => !v)}
    >
      <>
        {nutritionQuery.isLoading && (
          <div className="pt-4 flex justify-center">
            <Loader2 size={18} className="animate-spin text-on-muted" />
          </div>
        )}
        {nutritionQuery.data && (
          <NutritionCard
            data={nutritionQuery.data}
            servings={activeServings}
            onEditRecipe={onEditRecipe}
          />
        )}
        {!nutritionQuery.isLoading &&
          !nutritionQuery.data &&
          nutritionQuery.isFetched && (
            <div className="flex flex-col items-start gap-2">
              <p className="text-sm text-on-muted">{t("nutrition.no_data")}</p>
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
      </>
    </CollapsibleDetailSection>
  );
}
