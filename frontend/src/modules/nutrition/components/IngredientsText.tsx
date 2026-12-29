import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";

/** The label's ingredient list, folded to three lines until asked for. */
export function IngredientsText({ ingredients }: { ingredients: string }) {
  const { t } = useTranslation(["nutrition", "common"]);
  const [showFullIngredients, setShowFullIngredients] = useState(false);

  return (
    <div className="flex-1 min-w-0">
      <p className="text-[10px] font-medium text-on-muted uppercase mb-1">
        {t("ingredients")}
      </p>
      <p
        className={`text-xs text-on-secondary italic leading-relaxed transition-all duration-300 ${
          showFullIngredients ? "" : "line-clamp-3"
        }`}
      >
        {ingredients}
      </p>
      {ingredients.length > 150 && (
        <Button
          type="button"
          onClick={() => setShowFullIngredients(!showFullIngredients)}
          variant="link"
          size="contentSm"
          className="min-h-touch md:min-h-0 min-w-touch md:min-w-0 px-0 mt-1 text-[10px] font-medium uppercase"
        >
          {showFullIngredients
            ? t("common:actions.lessOptions")
            : t("common:actions.moreOptions")}
        </Button>
      )}
    </div>
  );
}
