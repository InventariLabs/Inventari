import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Coins, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Sheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card } from "@/components/ui/Card";
import { CostFigure, CostGapNote } from "@/modules/maker/components/CostFigure";
import { EmptyBomNotice } from "@/modules/maker/components/EmptyBomNotice";
import { MissingRecipeNotice } from "@/modules/maker/components/MissingRecipeNotice";
import type { ProductOption } from "@/modules/maker/api/products";
import type { IngredientRunInput } from "@/modules/maker/types/maker";
import type { components } from "@/types/api-generated";
import { extractApiError } from "@/lib/errors";
import { useMoney } from "@/hooks/useMoney";
import { formatPercentLocale } from "@/utils/formatters";
import {
  useMargin,
  usePricingCompute,
  useSetMargin,
} from "@/modules/maker/hooks/usePricing";
import { FIELD_LABEL_CLASS } from "@/module-sdk";

interface PricingCalculatorProps {
  open: boolean;
  onClose: () => void;
  templateId: string | undefined;
  producedQty: string;
  /** The product's unit, which the quantity is counted in. */
  unit?: string | null;
  /**
   * When this product has no formula, the notice can open the create sheet on
   * it.
   */
  product?: ProductOption | null;
  recipeId?: string | null;
  /**
   * What went into a run sized by its ingredients: the price then rests on
   * those quantities, not on the formula scaled to ``producedQty``.
   */
  fromIngredients?: IngredientRunInput | null;
  /**
   * The form sizes the run by its ingredients but they cannot be estimated yet:
   * the formula is priced instead, and the sheet says so.
   */
  pricesRecipe?: boolean;
  /** Where the run would draw its sub-assemblies, for the same cost. */
  outputLocationId?: string | null;
}

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(Math.max(value, min), max);
}

const STORED_MARGIN_ID = "maker-pricing-stored-margin";

/**
 * The stored margin and the product it is the default for. Named here because a
 * name of any length wraps in text but not on the save button below.
 */
function StoredMarginLine({
  margin,
  product,
}: {
  margin: components["schemas"]["MarginResponse"];
  product: ProductOption | null | undefined;
}) {
  const { t } = useTranslation("maker");
  return (
    <div id={STORED_MARGIN_ID} className="text-xs text-on-muted">
      {product
        ? t("pricing.currentDefaultFor", { name: product.name })
        : t("pricing.currentDefault")}{" "}
      <span className="font-medium text-on">
        {formatPercentLocale(margin.target_margin_pct, 1)}
      </span>
      {margin.is_default && (
        <span className="ml-2 text-on-muted italic">
          {t("pricing.isDefault")}
        </span>
      )}
    </div>
  );
}

/**
 * Saving waits for a result with something to price, or the default would be
 * set for a price nobody saw.
 */
function marginDefaultSavable(
  templateId: string | undefined,
  result: { ingredient_count: number } | undefined,
  saving: boolean,
): boolean {
  return !!templateId && !saving && !!result && result.ingredient_count > 0;
}

/**
 * Live preview of unit cost → sale price at a margin. The margin can be saved
 * as the template's default (``meta_data['maker']['target_margin_pct']``).
 */
export function PricingCalculator({
  open,
  onClose,
  templateId,
  producedQty,
  unit,
  product,
  recipeId,
  fromIngredients,
  pricesRecipe,
  outputLocationId,
}: PricingCalculatorProps) {
  const { t } = useTranslation("maker");
  const money = useMoney();

  const { data: storedMargin, isLoading: marginLoading } = useMargin(
    open ? templateId : undefined,
  );
  const computeMutation = usePricingCompute();
  const setMarginMutation = useSetMargin(templateId ?? "");

  const [marginInput, setMarginInput] = useState<string>("30");
  const [qtyInput, setQtyInput] = useState<string>(producedQty);
  // The stored margin seeds the field once per opening. It is not reapplied
  // when the reader types "30" (the field's own default) or chose a margin
  // before the answer arrived.
  const storedMarginAppliedFor = useRef<string | null>(null);
  const marginTouchedFor = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setQtyInput(producedQty);
    }
  }, [open, producedQty]);

  // A result belongs to the product and the opening it was computed for.
  const { reset: resetCompute } = computeMutation;
  useEffect(() => {
    resetCompute();
  }, [templateId, open, resetCompute]);

  useEffect(() => {
    if (!open || !templateId) {
      storedMarginAppliedFor.current = null;
      marginTouchedFor.current = null;
      return;
    }
    if (!storedMargin || marginLoading) return;
    if (storedMarginAppliedFor.current === templateId) return;
    // The reader's own number stands, even one typed before the stored margin
    // arrived.
    if (marginTouchedFor.current === templateId) return;
    storedMarginAppliedFor.current = templateId;
    setMarginInput(storedMargin.target_margin_pct);
  }, [open, storedMargin, marginLoading, templateId]);

  const changeMargin = (value: string) => {
    if (templateId) marginTouchedFor.current = templateId;
    setMarginInput(value);
  };

  const margin = clamp(Number(marginInput), 0, 95);
  const qty = clamp(Number(qtyInput), 0, 9999);

  function handlePreview() {
    if (!templateId) return;
    if (qty <= 0) {
      toast.error(t("pricing.errors.qty"));
      return;
    }
    computeMutation.mutate({
      template_id: templateId,
      produced_qty: String(qty),
      target_margin_pct: String(margin),
      ...(recipeId ? { recipe_id: recipeId } : {}),
      ...(outputLocationId ? { output_location_id: outputLocationId } : {}),
      ...(fromIngredients ? { from_ingredients: fromIngredients } : {}),
    });
  }

  function handleSaveDefault() {
    if (!templateId) return;
    setMarginMutation.mutate(String(margin), {
      onSuccess: () => {
        toast.success(t("pricing.saved"));
      },
      onError: (err) => {
        toast.error(extractApiError(err, t("pricing.saveFailed")));
      },
    });
  }

  const result = computeMutation.data;
  const storedShown = storedMargin !== undefined && !marginLoading;
  const canSaveDefault = marginDefaultSavable(
    templateId,
    result,
    setMarginMutation.isPending,
  );

  // An ingredient with no rate is priced at zero, so with nothing priced a
  // suggested sale price of 0.00 would be no suggestion.
  const unpriced = result?.unrated_ingredient_count ?? 0;
  const priced = (result?.ingredient_count ?? 0) - unpriced;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      maxWidth="md"
      aria-label={t("pricing.title")}
    >
      <div className="px-6 pt-6 pb-4 border-b border-border">
        <div className="flex items-center gap-2 text-base md:text-lg font-semibold text-on">
          <Sparkles size={20} />
          {t("pricing.title")}
        </div>
        <p className="text-sm text-on-muted mt-1">{t("pricing.subtitle")}</p>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-3.5 md:space-y-5">
        {/* Say plainly that this prices the formula, not the batch being
            entered. */}
        {pricesRecipe && (
          <Card
            className="p-3 bg-amber-50 border-amber-100 text-on-warning text-sm"
            role="status"
            data-testid="maker-pricing-recipe-fallback"
          >
            {t("pricing.recipeFallback")}
          </Card>
        )}

        {storedShown && (
          <StoredMarginLine margin={storedMargin} product={product} />
        )}

        <Input
          type="number"
          step="any"
          min="0"
          label={t("pricing.qtyLabel")}
          suffix={unit ?? undefined}
          value={qtyInput}
          onChange={(e) => setQtyInput(e.target.value)}
        />

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              id="maker-pricing-margin-label"
              htmlFor="maker-pricing-margin-slider"
              className={FIELD_LABEL_CLASS}
            >
              {t("pricing.marginLabel")}
            </label>
            <span className="text-sm font-medium text-on tabular-nums">
              {formatPercentLocale(margin, 1)}
            </span>
          </div>
          <input
            id="maker-pricing-margin-slider"
            type="range"
            min={0}
            max={95}
            step={0.5}
            value={Number(marginInput)}
            onChange={(e) => changeMargin(e.target.value)}
            className="w-full accent-accent-600"
            data-testid="maker-pricing-slider"
          />
          {/* The slider and the field edit one value: the label points at the
              slider, the field takes its name from it. */}
          <Input
            type="number"
            step="any"
            min="0"
            max="95"
            aria-labelledby="maker-pricing-margin-label"
            suffix="%"
            value={marginInput}
            onChange={(e) => changeMargin(e.target.value)}
            className="text-right tabular-nums"
          />
        </div>

        {/* Saving the margin is the side action of this sheet. */}
        <Button
          onClick={handlePreview}
          disabled={qty <= 0 || computeMutation.isPending}
          className="w-full"
          data-testid="maker-pricing-preview-button"
        >
          {computeMutation.isPending
            ? t("pricing.calculating")
            : t("pricing.preview")}
        </Button>

        {/* A margin on nothing is 0.00, which reads as an answer. Say which
            nothing it is: no formula leads to creating one, an unfilled one to
            its composition. */}
        {result && result.recipe_state === "no_recipe" && (
          <MissingRecipeNotice product={product} />
        )}
        {result &&
          result.ingredient_count === 0 &&
          result.recipe_state !== "no_recipe" && (
            <EmptyBomNotice recipeId={result.recipe_id} />
          )}

        {result && result.ingredient_count > 0 && (
          <Card className="p-4 bg-accent-50 space-y-2">
            {/* The CostGapNote below prints the gap once for all three figures,
                so they point at it (describedBy) instead of each reading it to
                a screen reader. */}
            <div className="flex items-baseline justify-between">
              <span className="text-xs uppercase tracking-widest text-on-muted font-medium">
                {t("pricing.totalCost")}
              </span>
              <span className="font-mono text-sm text-on-secondary">
                <CostFigure
                  value={result.total_cost}
                  priced={priced}
                  unpriced={unpriced}
                  announce={false}
                  describedBy="pricing-gap-note"
                />
              </span>
            </div>
            {/* What the total is made of. Fixed costs and labour appear when
                the formula has them. */}
            <dl
              className="space-y-0.5 text-xs text-on-muted"
              data-testid="maker-pricing-cost-parts"
            >
              <div className="flex items-baseline justify-between">
                <dt>{t("pricing.ingredientsCost")}</dt>
                <dd className="font-mono">
                  <CostFigure
                    value={result.ingredients_cost}
                    priced={priced}
                    unpriced={unpriced}
                    announce={false}
                    describedBy="pricing-gap-note"
                  />
                </dd>
              </div>
              {Number(result.fixed_cost) > 0 && (
                <div className="flex items-baseline justify-between">
                  <dt>{t("pricing.fixedCost")}</dt>
                  <dd className="font-mono">{money(result.fixed_cost)}</dd>
                </div>
              )}
              {Number(result.labour_cost) > 0 && (
                <div className="flex items-baseline justify-between">
                  <dt>{t("pricing.labourCost")}</dt>
                  <dd className="font-mono">{money(result.labour_cost)}</dd>
                </div>
              )}
            </dl>
            <div className="flex items-baseline justify-between">
              <span className="text-xs uppercase tracking-widest text-on-muted font-medium">
                {/* Today's rates, not a measurement, so it says "estimated"
                    like the card above the tab. */}
                {t("pricing.unitCostEstimated")}
              </span>
              <span className="font-mono text-sm text-on-secondary">
                <CostFigure
                  value={result.unit_cost}
                  priced={priced}
                  unpriced={unpriced}
                  perUnit
                  announce={false}
                  describedBy="pricing-gap-note"
                />
              </span>
            </div>
            <div className="border-t border-accent-200/50 my-1" />
            <div className="flex items-baseline justify-between">
              <span className="text-xs uppercase tracking-widest text-on-muted font-medium flex items-center gap-1">
                <Coins size={12} />
                {t("pricing.suggestedPrice")}
              </span>
              <span className="text-2xl font-semibold text-accent-700 tabular-nums">
                <CostFigure
                  value={result.unit_sale_price}
                  priced={priced}
                  unpriced={unpriced}
                  perUnit
                  price
                  announce={false}
                  describedBy="pricing-gap-note"
                />
              </span>
            </div>
            <CostGapNote
              priced={priced}
              unpriced={unpriced}
              id="pricing-gap-note"
              perUnit
            />
          </Card>
        )}

        {computeMutation.error && (
          <Card className="p-3 bg-red-50 border-red-100 text-red-700 text-xs">
            {extractApiError(
              computeMutation.error,
              t("pricing.errors.compute"),
            )}
          </Card>
        )}
      </div>

      <div className="bar-controls px-6 py-4 border-t border-border flex items-center justify-between gap-3">
        <Button variant="ghost" onClick={onClose}>
          {t("pricing.close")}
        </Button>
        <Button
          variant="outline"
          onClick={handleSaveDefault}
          leftIcon={<Save size={16} />}
          disabled={!canSaveDefault}
          // The stored margin's line says whose margin it saves.
          aria-describedby={storedShown ? STORED_MARGIN_ID : undefined}
          data-testid="maker-pricing-save-default"
        >
          {setMarginMutation.isPending
            ? t("pricing.saving")
            : t("pricing.saveDefault")}
        </Button>
      </div>
    </Sheet>
  );
}
