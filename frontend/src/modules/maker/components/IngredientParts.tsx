import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDecimalQty, formatQuantityValue } from "@/utils/formatters";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import { weight } from "@/modules/maker/lib/weight";
import type { ClassShare, EstimateRead } from "@/modules/maker/types/maker";

/** The classes' split as put in beside the recipe's: a hint, not a refusal. */
export function ClassSplit({ split }: { split: ClassShare[] }) {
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

export function Estimate({
  estimate,
  onUseLimiting,
  brief = false,
}: {
  estimate: EstimateRead;
  onUseLimiting: () => void;
  /** The figure and what it does not count, without how it was reached. */
  brief?: boolean;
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
      {!brief && (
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
      )}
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
