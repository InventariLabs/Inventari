import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import type { ProductOption } from "@/modules/maker/api/products";

/** One ingredient of a recipe not saved yet: what, how much, in what unit. */
export interface DraftIngredient {
  /** What tells this row from another that lists the same product. */
  key: string;
  product: ProductOption;
  qty: string;
  uomId: string;
}

/** Why a row cannot be saved as it stands, said under the field it is about. */
export interface DraftIngredientError {
  qty?: string;
  unitMessage?: string;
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
  // A product picked twice is not added a second time; the sentence says why,
  // and goes when that row does or another ingredient is added.
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const duplicate = duplicateId !== null && taken.has(duplicateId);

  const update = (index: number, patch: Partial<DraftIngredient>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-3">
      {rows.map((row, index) => (
        <IngredientRow
          key={row.key}
          row={row}
          index={index}
          error={errors[index]}
          onChange={(patch) => update(index, patch)}
          onRemove={() => onChange(rows.filter((_, i) => i !== index))}
        />
      ))}
      <ProductSearchInput
        label={t("newRecipe.addIngredient")}
        placeholder={t("bom.childPlaceholder")}
        testId="maker-new-recipe-ingredient-search"
        excludeTemplateId={outputTemplateId}
        onSelect={(product) => {
          if (taken.has(product.product_template_id)) {
            setDuplicateId(product.product_template_id);
            return;
          }
          setDuplicateId(null);
          // The unit starts empty: preset to the stock unit, a "400" meant
          // as grams is saved as 400 packs or kilograms.
          onChange([
            ...rows,
            { key: crypto.randomUUID(), product, qty: "", uomId: "" },
          ]);
        }}
      />
      {duplicate && (
        <p
          role="alert"
          className="text-xs font-medium text-red-600"
          data-testid="maker-new-recipe-ingredient-duplicate"
        >
          {t("composition.errors.duplicateIngredient")}
        </p>
      )}
    </div>
  );
}

function IngredientRow({
  row,
  index,
  error,
  onChange,
  onRemove,
}: {
  row: DraftIngredient;
  index: number;
  error: DraftIngredientError | undefined;
  onChange: (patch: Partial<DraftIngredient>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("maker");
  const { product } = row;
  return (
    <div
      className="flex flex-wrap items-start gap-2"
      data-testid="maker-new-recipe-ingredient"
    >
      {/* A line of its own on a phone: beside the quantity it left no room
          for the unit and the remove button, which wrapped under it. */}
      <p className="w-full text-sm font-medium text-on sm:w-auto sm:min-w-40 sm:flex-1 sm:pt-2">
        {product.name}
      </p>
      <Input
        inputMode="decimal"
        aria-label={t("newRecipe.qtyOf", { name: product.name })}
        value={row.qty}
        onChange={(e) => onChange({ qty: e.target.value })}
        error={error?.qty}
        wrapperClassName="w-24 shrink-0"
        data-testid={`maker-new-recipe-qty-${index}`}
      />
      <div className="w-28 shrink-0">
        <UomSelect
          compact
          inline
          value={row.uomId || null}
          onChange={(uomId) => onChange({ uomId })}
          convertibleTo={
            product.uom_id
              ? [product.uom_id, ...(product.measure_uom_ids ?? [])]
              : null
          }
        />
        {error?.unitMessage && (
          <p className="mt-1 text-xs text-red-600" role="alert">
            {error.unitMessage}
          </p>
        )}
      </div>
      {/* ui-pattern: destructive-as-neutral — the row lives in the
          unsaved form; nothing is written until the recipe is saved */}
      <Button
        variant="ghost"
        size="icon"
        onClick={onRemove}
        aria-label={t("newRecipe.removeIngredient", { name: product.name })}
      >
        <Trash2 size={16} className="text-red-500" />
      </Button>
    </div>
  );
}
