import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PhoneListRow } from "@/module-sdk";
import { NutritionBadge } from "@/modules/recipes/components/NutritionBadge";
import { formatNumberLocale } from "@/utils/formatters";
import type { NutritionTableRowProps } from "./NutritionTableRow";

/** Each figure, and its name in a form and in a list. */
const FIGURES = [
  {
    field: "protein_g",
    input: "ingredient_defaults.nutrient_protein_g",
    name: "ingredient_defaults.col_protein",
  },
  {
    field: "fat_g",
    input: "ingredient_defaults.nutrient_fat_g",
    name: "ingredient_defaults.col_fat",
  },
  {
    field: "carbs_g",
    input: "ingredient_defaults.nutrient_carbs_g",
    name: "ingredient_defaults.col_carbs",
  },
  {
    field: "fiber_g",
    input: "ingredient_defaults.nutrient_fiber_g",
    name: "ingredient_defaults.col_fiber",
  },
  {
    field: "sugar_g",
    input: "ingredient_defaults.nutrient_sugar_g",
    name: "ingredient_defaults.col_sugar",
  },
  {
    field: "salt_g",
    input: "ingredient_defaults.nutrient_salt_g",
    name: "ingredient_defaults.col_salt",
  },
] as const;

/**
 * An ingredient's figures on a phone. The row opens in place on every figure;
 * who may override them gets the fields at once.
 */
export function NutritionPhoneRow({
  row,
  canWrite,
  isEditing,
  draft,
  isPending,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onResetOverride,
  onDraftChange,
}: NutritionTableRowProps) {
  const { t } = useTranslation(["recipes", "common"]);

  return (
    <PhoneListRow
      title={row.name}
      onOpen={() => (isEditing ? onCancelEdit() : onStartEdit(row))}
      expanded={isEditing}
      badges={
        !row.is_system && (
          <Badge variant="info">{t("ingredient_defaults.custom")}</Badge>
        )
      }
      value={`${formatNumberLocale(row.calories_kcal, 0)} ${t("ingredient_defaults.col_kcal")}`}
      panel={
        canWrite ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              onSaveEdit(row);
            }}
          >
            <div className="field-row grid grid-cols-2 gap-3">
              {[
                {
                  field: "calories_kcal",
                  input: "ingredient_defaults.nutrient_calories_kcal",
                } as const,
                ...FIGURES,
              ].map(({ field, input }) => (
                <Input
                  key={field}
                  label={t(input)}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={draft?.[field] ?? ""}
                  onChange={(e) => onDraftChange(field, e.target.value)}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" isLoading={isPending}>
                {t("common:actions.save")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onCancelEdit}
              >
                {t("common:actions.cancel")}
              </Button>
              {!row.is_system && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onResetOverride(row)}
                >
                  {t("ingredient_defaults.tooltip_reset")}
                </Button>
              )}
            </div>
          </form>
        ) : (
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
            {FIGURES.map(({ field, name }) => (
              <div key={field} className="contents">
                <dt className="text-on-secondary">{t(name)}</dt>
                <dd className="text-right">
                  <NutritionBadge value={row[field]} unit="g" />
                </dd>
              </div>
            ))}
          </dl>
        )
      }
    >
      <p className="truncate text-xs text-on-secondary">
        {t("ingredient_defaults.col_protein")}{" "}
        <NutritionBadge value={row.protein_g} unit="g" /> ·{" "}
        {t("ingredient_defaults.col_fat")}{" "}
        <NutritionBadge value={row.fat_g} unit="g" />
      </p>
    </PhoneListRow>
  );
}
