import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { Input } from "@/components/ui/Input";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { NativeSelect, QUANTITY_STEP } from "@/module-sdk";
import { formatDecimalQty, formatQuantityValue } from "@/utils/formatters";
import { EmptyBomNotice } from "@/modules/maker/components/EmptyBomNotice";
import type { IngredientRunForm } from "@/modules/maker/hooks/useIngredientRun";
import type { EstimateMethod, EstimateRead } from "@/modules/maker/types/maker";

/**
 * "What went in": every ingredient of the recipe, starting at one batch, how
 * to estimate the output from them, and the estimate with how it was reached.
 */
export function IngredientRunFields({ run }: { run: IngredientRunForm }) {
  const { t } = useTranslation("maker");
  if (run.error) {
    return <QueryFailure error={run.error} onRetry={run.retry} />;
  }
  if (run.isEmptyRecipe) {
    return <EmptyBomNotice recipeId={run.recipeId} />;
  }
  if (run.rows.length === 0) return null;

  return (
    <div className="space-y-4">
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-on">
          {t("fromIngredients.wentIn")}
        </legend>
        <p className="text-xs text-on-muted">
          {t("fromIngredients.wentInHint")}
        </p>
        {run.rows.map(({ line, qty, uomId }) => {
          const units = line.unit_options ?? [];
          return (
            <div key={line.template_id} className="flex items-end gap-2">
              <Input
                wrapperClassName="flex-1 min-w-0"
                label={line.name}
                type="number"
                step={QUANTITY_STEP}
                min="0"
                suffix={
                  units.length > 1
                    ? undefined
                    : unitLabel(t, line.uom_symbol) || undefined
                }
                value={qty}
                onChange={(e) => run.setQty(line.template_id, e.target.value)}
                data-testid={`maker-ingredient-qty-${line.template_id}`}
              />
              {units.length > 1 && (
                <NativeSelect
                  wrapperClassName="w-28 shrink-0"
                  aria-label={t("fromIngredients.unitOf", { name: line.name })}
                  value={uomId ?? ""}
                  onChange={(e) =>
                    run.setUnit(line.template_id, e.target.value)
                  }
                >
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unitLabel(t, unit.symbol)}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </div>
          );
        })}
      </fieldset>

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

      {run.estimateError ? (
        <InlineQueryError error={run.estimateError} onRetry={run.retry} />
      ) : null}
      <Card
        className="p-3 space-y-1 bg-surface-raised"
        role="status"
        data-testid="maker-run-estimate"
        hidden={!!run.estimateError}
      >
        {run.estimate ? (
          <Estimate
            estimate={run.estimate}
            onUseLimiting={() => run.setMethod("LIMITING")}
          />
        ) : (
          <p className="text-sm text-on-secondary">
            {run.isComplete
              ? t("fromIngredients.estimating")
              : t("fromIngredients.incomplete")}
          </p>
        )}
      </Card>
    </div>
  );
}

/** A weight in grams as a person reads it: kilograms from one kilogram up. */
function weight(t: TFunction<"maker">, grams: string | null | undefined) {
  const value = Number(grams ?? 0);
  return value >= 1000
    ? formatQuantityLocalized(t, String(value / 1000), "kg")
    : formatQuantityLocalized(t, grams, "g");
}

function Estimate({
  estimate,
  onUseLimiting,
}: {
  estimate: EstimateRead;
  onUseLimiting: () => void;
}) {
  const { t } = useTranslation("maker");
  const unit = estimate.output_uom_symbol;
  if (estimate.problem === "weight") {
    return (
      <div className="space-y-2">
        <p className="text-sm text-on-warning">
          {t("fromIngredients.noWeight", {
            names: (estimate.unweighed ?? []).join(", "),
          })}
        </p>
        <Button variant="outline" size="sm" onClick={onUseLimiting}>
          {t("fromIngredients.useLimiting")}
        </Button>
      </div>
    );
  }
  if (estimate.problem === "unit" || estimate.problem === "fraction") {
    return (
      <p className="text-sm text-on-warning">
        {estimate.problem === "unit"
          ? t("fromIngredients.badUnit", {
              names: (estimate.mismatched ?? []).join(", "),
            })
          : t("fromIngredients.fraction", {
              names: (estimate.fractional ?? []).join(", "),
            })}
      </p>
    );
  }
  if (estimate.planned_qty == null || estimate.batches == null) {
    return (
      <p className="text-sm text-on-warning">{t("fromIngredients.nothing")}</p>
    );
  }
  const batches = formatQuantityValue(formatDecimalQty(estimate.batches, 2));
  const batchYield = formatQuantityLocalized(t, estimate.batch_yield_qty, unit);
  const skipped = estimate.skipped ?? [];
  return (
    <>
      <p className="text-base font-semibold text-on">
        {t("fromIngredients.estimate", {
          qty: formatQuantityLocalized(t, estimate.planned_qty, unit),
        })}
      </p>
      <p className="text-sm text-on-secondary">
        {estimate.method === "WEIGHT"
          ? t("fromIngredients.byWeight", {
              putIn: weight(t, estimate.weight_in_g),
              batch: weight(t, estimate.batch_weight_g),
              batches,
              yield: batchYield,
            })
          : t("fromIngredients.byLimiting", {
              name: estimate.limiting_name,
              batches,
              yield: batchYield,
            })}
      </p>
      {skipped.length > 0 && (
        <p className="text-xs text-on-muted">
          {t("fromIngredients.skipped", { names: skipped.join(", ") })}
        </p>
      )}
    </>
  );
}
