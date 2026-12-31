import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { useIsHomeProfile } from "@/module-sdk";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import {
  ClassSplit,
  Estimate,
} from "@/modules/maker/components/IngredientParts";
import { IngredientBatchPicker } from "@/modules/maker/components/IngredientBatchPicker";
import { PricingCalculator } from "@/modules/maker/components/PricingCalculator";
import { ProductionPreviewSheet } from "@/modules/maker/components/ProductionPreviewSheet";
import { CostLine } from "@/modules/maker/components/RunCost";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import type { ProductOption } from "@/modules/maker/api/products";
import type { StartForm } from "@/modules/maker/hooks/useStartForm";
import type { EstimateMethod } from "@/modules/maker/types/maker";

/** What the calculator prices: what came out or should, else one unit. */
function producedQuantity(form: StartForm): string {
  const qty =
    form.source === "output" && Number(form.qty) > 0
      ? String(Number(form.qty))
      : (form.ingredients.planned ?? "1");
  // A quantity from the ingredients can carry more places than the three a
  // run's column keeps; the calculator takes the same three.
  return plannedYieldQty(qty) || "1";
}

/**
 * What a price is computed on: a run sized by its ingredients is priced on
 * them.
 */
function pricingRun(form: StartForm) {
  const fromIngredients =
    form.source === "ingredients" ? form.ingredients.input : null;
  return {
    recipeId: form.recipeId,
    fromIngredients,
    // Sized by ingredients that cannot be estimated yet: the calculator falls
    // back to the formula, and says so.
    pricesRecipe: form.source === "ingredients" && fromIngredients === null,
    outputLocationId: form.storageId || null,
  };
}

/** How a run sized by its ingredients is estimated, and how that came out. */
function EstimateChoice({ form }: { form: StartForm }) {
  const { t } = useTranslation("maker");
  const run = form.ingredients;
  return (
    <>
      <ChoiceGroup
        label={t("fromIngredients.method.label")}
        layout="grid2"
        options={[
          {
            id: "WEIGHT",
            label: t("fromIngredients.method.weight"),
            description: t("fromIngredients.method.weightHint"),
          },
          {
            id: "LIMITING",
            label: t("fromIngredients.method.limiting"),
            description: t("fromIngredients.method.limitingHint"),
          },
        ]}
        value={run.method}
        onChange={(id) => run.setMethod(id as EstimateMethod)}
      />
      {run.estimate && !run.estimate.problem && (
        <div className="space-y-1">
          <Estimate
            estimate={run.estimate}
            onUseLimiting={() => run.setMethod("LIMITING")}
          />
        </div>
      )}
      <ClassSplit split={run.estimate?.class_split ?? []} />
    </>
  );
}

/** The day the output keeps until, proposed from the product's shelf life. */
function BestBefore({ form }: { form: StartForm }) {
  const { t } = useTranslation("maker");
  const home = useIsHomeProfile();
  const days = form.preview.data?.shelf_life_days;
  return (
    <div className="space-y-1">
      <DateInput
        id="maker-create-best-before"
        label={t("batches.bestBeforeLabel")}
        value={form.bestBefore}
        onChange={form.setBestBefore}
        min={form.today}
        presets={["plus6Months", "plus1Year"]}
      />
      <p className="text-xs text-on-muted">
        {days
          ? t("batches.bestBeforeFromShelfLife", { count: days })
          : t(
              home
                ? "batches.bestBeforeNoShelfLifeHome"
                : "batches.bestBeforeNoShelfLife",
            )}
      </p>
    </div>
  );
}

/**
 * Everything a start can say beyond what goes in and when, closed until it is
 * wanted and already filled in: the place, the number, the note, the batches
 * the ingredients come from and what it all costs.
 */
export function StartMore({
  form,
  product,
  locationField,
}: {
  form: StartForm;
  product: ProductOption;
  /** Absent while the card itself asks for the place. */
  locationField: ReactNode;
}) {
  const { t } = useTranslation("maker");
  const home = useIsHomeProfile();
  const [showPreview, setShowPreview] = useState(false);
  const [showPricing, setShowPricing] = useState(false);
  const pricedRun = pricingRun(form);
  const preview = form.preview.data;
  return (
    <Disclosure title={t("start.more")} data-testid="maker-create-more">
      {locationField}
      {form.source === "ingredients" && <EstimateChoice form={form} />}
      {form.kind === "made" && <BestBefore form={form} />}
      {/* A named run lets a recall of an ingredient follow it on to the
          customers of what it made. A home is never asked for a number. */}
      {!home && !form.order && (
        <Input
          label={t("create.outputLotLabel")}
          description={t("create.outputLotHint")}
          value={form.lot}
          onChange={(e) => form.setLot(e.target.value)}
          maxLength={100}
          data-testid="maker-create-output-lot-input"
        />
      )}
      <Textarea
        label={t("create.notesLabel")}
        value={form.notes}
        onChange={(e) => form.setNotes(e.target.value)}
        rows={3}
        placeholder={t("create.notesPlaceholder")}
        data-testid="maker-create-notes"
      />
      {/* A plan decides its batches when it closes. */}
      {form.kind !== "planned" && (
        <IngredientBatchPicker choice={form.batches} />
      )}
      {preview && (preview.ingredients ?? []).length > 0 && (
        <CostLine preview={preview} />
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowPreview(true)}
          disabled={!form.payload || form.noRecipe}
          data-testid="maker-create-preview-button"
        >
          {t("create.preview")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowPricing(true)}
          disabled={form.noRecipe}
          leftIcon={<Sparkles size={16} />}
          data-testid="maker-create-pricing-button"
        >
          {t("pricing.openButton")}
        </Button>
      </div>
      <ProductionPreviewSheet
        open={showPreview}
        onClose={() => setShowPreview(false)}
        breakdown={preview}
        isLoading={form.preview.isFetching && !preview}
        error={form.preview.error ?? null}
        outputProduct={product}
      />
      <PricingCalculator
        open={showPricing}
        onClose={() => setShowPricing(false)}
        templateId={product.product_template_id}
        producedQty={producedQuantity(form)}
        unit={form.unit}
        product={product}
        recipeId={pricedRun.recipeId}
        fromIngredients={pricedRun.fromIngredients}
        pricesRecipe={pricedRun.pricesRecipe}
        outputLocationId={pricedRun.outputLocationId}
      />
    </Disclosure>
  );
}
