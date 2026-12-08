import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { resolveLang } from "@/i18n/languages";
import RecipeIngredientRow from "./RecipeIngredientRow";
import type { IngredientDraft } from "./RecipeIngredientRow";
import { useIngredientStockUnits } from "@/modules/recipes/hooks/useIngredientStockUnits";
import { useUnitConversions } from "@/modules/recipes/hooks/useUnitConversions";

export type { IngredientDraft } from "./RecipeIngredientRow";

interface Props {
  ingredients: IngredientDraft[];
  errors: Record<string, string>;
  onUpdate: (
    key: number,
    field: keyof IngredientDraft,
    value: IngredientDraft[keyof IngredientDraft],
  ) => void;
  onRemove: (key: number) => void;
  onAdd: () => void;
  onNameBlur: (ing: IngredientDraft) => void;
}

export default function RecipeIngredientsSection({
  ingredients,
  errors,
  onUpdate,
  onRemove,
  onAdd,
  onNameBlur,
}: Props) {
  const { t, i18n } = useTranslation(["recipes", "common"]);
  const lang = resolveLang(i18n.language);
  // The conversion table, read once for the whole sheet: the rows say which
  // household measures each line may be written in and what they amount to.
  // A failed read is said beside the stock units' one, with its own retry —
  // the sheet would otherwise offer no household measure and look like a
  // table that holds none.
  const {
    data: conversions = [],
    isError: conversionsFailed,
    error: conversionsError,
    refetch: refetchConversions,
  } = useUnitConversions(lang);
  // Each linked ingredient's stock unit, so a row offers only the units the
  // maker can convert into it. One query for the whole sheet.
  const {
    stockUnits,
    isError: stockUnitsFailed,
    error: stockUnitsError,
    refetch: refetchStockUnits,
  } = useIngredientStockUnits(
    ingredients.map((ing) => ing.template_id ?? null),
  );

  return (
    <div>
      {/* h3: the sheet's own SheetTitle is the h2 above it (§2.11). */}
      <h3 className="text-sm font-semibold text-on-secondary mb-2">
        {t("form.ingredients_section")}
      </h3>
      {(stockUnitsFailed || conversionsFailed) && (
        <div className="mb-2">
          <InlineQueryError
            error={stockUnitsFailed ? stockUnitsError : conversionsError}
            onRetry={stockUnitsFailed ? refetchStockUnits : refetchConversions}
          />
        </div>
      )}
      <div className="space-y-2">
        {ingredients.map((ing, idx) => (
          <RecipeIngredientRow
            key={ing._key}
            ing={ing}
            idx={idx}
            errors={errors}
            onUpdate={onUpdate}
            onRemove={onRemove}
            onNameBlur={onNameBlur}
            stockUnit={
              ing.template_id ? stockUnits[ing.template_id] : undefined
            }
            conversions={conversions}
          />
        ))}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onAdd}
        className="mt-2 gap-1"
      >
        <Plus size={16} />
        {t("form.add_ingredient")}
      </Button>
    </div>
  );
}
