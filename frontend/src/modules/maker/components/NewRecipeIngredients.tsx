import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import type { ProductOption } from "@/modules/maker/api/products";

/** One ingredient of a recipe not saved yet: what, how much, in what unit. */
export interface DraftIngredient {
  product: ProductOption;
  qty: string;
  uomId: string;
}

/** Why a row cannot be saved as it stands, said under the field it is about. */
export interface DraftIngredientError {
  qty?: string;
  unit?: string;
}

interface NewRecipeIngredientsProps {
  rows: DraftIngredient[];
  onChange: (rows: DraftIngredient[]) => void;
  errors: DraftIngredientError[];
  /** The product the recipe makes, which cannot go into it. */
  outputTemplateId: string | null;
}

/**
 * The ingredients of a recipe being written: a row per ingredient and a
 * search below them that adds the next one. A product typed here that does
 * not exist yet is created in the search's own panel, with its unit asked
 * there, as the product the recipe makes is.
 */
export function NewRecipeIngredients({
  rows,
  onChange,
  errors,
  outputTemplateId,
}: NewRecipeIngredientsProps) {
  const { t } = useTranslation("maker");
  const taken = new Set(rows.map((row) => row.product.product_template_id));

  const update = (index: number, patch: Partial<DraftIngredient>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-3">
      {rows.map((row, index) => (
        <div
          key={row.product.product_template_id}
          className="flex flex-wrap items-start gap-2"
          data-testid="maker-new-recipe-ingredient"
        >
          <p className="min-w-40 flex-1 pt-2 text-sm font-medium text-on">
            {row.product.name}
          </p>
          <Input
            inputMode="decimal"
            aria-label={t("newRecipe.qtyOf", { name: row.product.name })}
            value={row.qty}
            onChange={(e) => update(index, { qty: e.target.value })}
            error={errors[index]?.qty}
            wrapperClassName="w-24 shrink-0"
            data-testid={`maker-new-recipe-qty-${index}`}
          />
          <div className="w-28 shrink-0">
            <UomSelect
              compact
              inline
              value={row.uomId || null}
              onChange={(uomId) => update(index, { uomId })}
              convertibleTo={
                row.product.uom_id
                  ? [row.product.uom_id, ...(row.product.measure_uom_ids ?? [])]
                  : null
              }
            />
            {errors[index]?.unit && (
              <p className="mt-1 text-xs text-red-600" role="alert">
                {errors[index]?.unit}
              </p>
            )}
          </div>
          {/* ui-pattern: destructive-as-neutral — the row lives in the
              unsaved form; nothing is written until the recipe is saved */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
            aria-label={t("newRecipe.removeIngredient", {
              name: row.product.name,
            })}
          >
            <Trash2 size={16} className="text-red-500" />
          </Button>
        </div>
      ))}
      <ProductSearchInput
        label={t("newRecipe.addIngredient")}
        placeholder={t("bom.childPlaceholder")}
        testId="maker-new-recipe-ingredient-search"
        excludeTemplateId={outputTemplateId}
        onSelect={(product) => {
          if (taken.has(product.product_template_id)) return;
          onChange([
            ...rows,
            { product, qty: "", uomId: product.uom_id ?? "" },
          ]);
        }}
      />
    </div>
  );
}
