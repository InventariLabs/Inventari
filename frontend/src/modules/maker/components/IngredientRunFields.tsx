import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { Input } from "@/components/ui/Input";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import {
  extractApiError,
  extractApiErrorCode,
  isServerRefusal,
} from "@/lib/errors";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { NativeSelect, QUANTITY_STEP } from "@/module-sdk";
import { formatDecimalQty, formatQuantityValue } from "@/utils/formatters";
import { EmptyBomNotice } from "@/modules/maker/components/EmptyBomNotice";
import { MissingRecipeNotice } from "@/modules/maker/components/MissingRecipeNotice";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductOption } from "@/modules/maker/api/products";
import type {
  IngredientRunForm,
  StatedRow,
} from "@/modules/maker/hooks/useIngredientRun";
import type {
  ClassShare,
  EstimateMethod,
  EstimateRead,
} from "@/modules/maker/types/maker";

/**
 * "What went in": every ingredient, starting at one batch, how to estimate the
 * output from them, and the estimate with how it was reached. A product without
 * a recipe is told the way out; another refusal says the server's reason, and
 * only a failure offers a retry.
 */
export function IngredientRunFields({
  run,
  product = null,
}: {
  run: IngredientRunForm;
  /** The product the run makes: a missing recipe is named after it. */
  product?: ProductOption | null;
}) {
  const { t } = useTranslation("maker");
  if (run.error) {
    if (extractApiErrorCode(run.error) === "PRODUCTION_NO_RECIPE") {
      return <MissingRecipeNotice product={product} />;
    }
    return isServerRefusal(run.error) ? (
      <QueryFailure
        error={run.error}
        message={extractApiError(run.error, t("preview.loadFailed"))}
      />
    ) : (
      <QueryFailure error={run.error} onRetry={run.retry} />
    );
  }
  if (run.isEmptyRecipe) {
    return <EmptyBomNotice recipeId={run.recipeId} />;
  }
  if (run.rows.length === 0) return null;

  const base = run.rows.filter((row) => row.isBase);
  const classes = base.some((row) => row.line.group_name);
  // The only base line typed is what the whole run is counted from; with others
  // typed too, it can go back to following them.
  const baseTyped = base.filter((row) => row.edited).length;
  return (
    <div className="space-y-4">
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-on">
          {t("fromIngredients.wentIn")}
        </legend>
        <p className="text-xs text-on-muted">
          {classes
            ? t("fromIngredients.scaleFromClasses")
            : t("fromIngredients.scaleFrom", {
                name: base[0]?.line.name ?? "",
              })}
        </p>
        {run.rows.map((row) => (
          <IngredientRow
            key={row.line.template_id}
            row={row}
            run={run}
            canFollow={row.edited && (!row.isBase || baseTyped > 1)}
          />
        ))}
        <ClassSplit split={run.estimate?.class_split ?? []} />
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

/**
 * One ingredient: its quantity and unit, the product filling a class, and the
 * way back to following the base for a line typed by hand.
 */
function IngredientRow({
  row,
  run,
  canFollow,
}: {
  row: StatedRow;
  run: IngredientRunForm;
  canFollow: boolean;
}) {
  const { t } = useTranslation("maker");
  const [picking, setPicking] = useState(false);
  const { line, qty, uomId, product } = row;
  const units = line.unit_options ?? [];
  const label = line.group_name
    ? t("fromIngredients.classLabel", {
        group: line.group_name,
        name: product?.name ?? line.name,
      })
    : line.name;
  return (
    <div className="space-y-1">
      <div className="flex items-end gap-2">
        <Input
          wrapperClassName="flex-1 min-w-0"
          label={label}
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
            aria-label={t("fromIngredients.unitOf", {
              name: product?.name ?? line.name,
            })}
            value={uomId ?? ""}
            onChange={(e) => run.setUnit(line.template_id, e.target.value)}
          >
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unitLabel(t, unit.symbol)}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {canFollow && (
          <Button
            variant="link"
            size="sm"
            onClick={() => run.follow(line.template_id)}
            data-testid={`maker-ingredient-follow-${line.template_id}`}
          >
            {t("fromIngredients.follow")}
          </Button>
        )}
        {line.group_name && !picking && (
          <Button
            variant="link"
            size="sm"
            onClick={() => setPicking(true)}
            data-testid={`maker-ingredient-fill-${line.template_id}`}
          >
            {t("fromIngredients.fillClass", { group: line.group_name })}
          </Button>
        )}
        {product && (
          <Button
            variant="link"
            size="sm"
            onClick={() => run.setProduct(line.template_id, null)}
          >
            {t("fromIngredients.fillWithOwn", { name: line.name })}
          </Button>
        )}
      </div>
      {picking && (
        <ProductSearchInput
          label={t("fromIngredients.fillClassLabel", {
            group: line.group_name,
          })}
          testId={`maker-ingredient-pick-${line.template_id}`}
          onSelect={(picked) => {
            setPicking(false);
            run.setProduct(
              line.template_id,
              picked.product_template_id === line.template_id
                ? null
                : { id: picked.product_template_id, name: picked.name },
            );
          }}
        />
      )}
    </div>
  );
}

/** The classes' split as put in beside the recipe's: a hint, not a refusal. */
function ClassSplit({ split }: { split: ClassShare[] }) {
  const { t } = useTranslation("maker");
  if (split.length === 0) return null;
  return (
    <div
      className="rounded-lg bg-surface-raised p-3 space-y-1"
      data-testid="maker-class-split"
    >
      <p className="text-xs font-medium text-on-secondary">
        {t("fromIngredients.split")}
      </p>
      <ul className="text-sm text-on space-y-0.5">
        {split.map((share) => (
          <li key={share.group_name} className="flex justify-between gap-3">
            <span className="min-w-0 truncate">{share.group_name}</span>
            <span className="tabular-nums shrink-0">
              {t("fromIngredients.splitShare", {
                share:
                  share.percent == null
                    ? "—"
                    : formatQuantityValue(formatDecimalQty(share.percent, 1)),
                planned: formatQuantityValue(
                  formatDecimalQty(share.recipe_percent, 1),
                ),
              })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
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
  const batchYield = formatQuantityLocalized(
    t,
    plannedYieldQty(estimate.batch_yield_qty),
    unit,
  );
  const skipped = estimate.skipped ?? [];
  const leftOut = estimate.unweighed ?? [];
  return (
    <>
      <p className="text-sm md:text-base font-semibold text-on">
        {t("fromIngredients.estimate", {
          qty: formatQuantityLocalized(t, estimate.planned_qty, unit),
        })}
      </p>
      <p className="text-sm text-on-secondary">
        {estimate.method === "WEIGHT"
          ? t("fromIngredients.byWeight", {
              putIn: weight(t, estimate.weight_in_g),
              output: formatQuantityLocalized(t, estimate.planned_qty, unit),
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
      {leftOut.length > 0 && (
        <p className="text-xs text-on-muted">
          {t("expectedLoss.leavesOut", { names: leftOut.join(", ") })}
        </p>
      )}
    </>
  );
}
