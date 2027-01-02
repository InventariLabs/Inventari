import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { StatStrip, type StatItem } from "@/module-sdk";
import { formatUnitCost } from "@/hooks/useMoney";
import { formatDecimalQty } from "@/utils/formatters";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { WeightLeavesOut } from "@/modules/maker/components/WeightLeavesOut";
import { lossFigure } from "@/modules/maker/lib/lossFigure";
import { plannedNote } from "@/modules/maker/lib/plannedNote";
import { runResult, type RunWeights } from "@/modules/maker/lib/runResult";
import { unpricedLinesOf } from "@/modules/maker/lib/runLines";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** What one unit cost, asked in the words of the unit the output is in. */
function unitCostLabel(
  t: TFunction<"maker">,
  symbol: string | null | undefined,
): string {
  if (symbol === "kg") return t("finished.costKg");
  if (symbol === "l") return t("finished.costLitre");
  if (symbol === "pcs" || symbol === "szt") return t("finished.costPiece");
  return t("finished.costUnit", {
    unit: unitLabel(t, symbol) || t("create.needs.unitFallback"),
  });
}

function lossItem(t: TFunction<"maker">, weights: RunWeights): StatItem {
  const figure = lossFigure(weights.percent);
  const expected =
    weights.expectedPercent === null
      ? null
      : t("fromIngredients.percent", {
          value: lossFigure(weights.expectedPercent).percent,
        });
  let note: string | null = null;
  if (expected !== null) {
    note = figure.gain
      ? t("finished.inRecipeLoss", { value: expected })
      : t("finished.inRecipe", { value: expected });
  }
  return {
    key: "loss",
    label: figure.gain ? t("finished.gained") : t("finished.lost"),
    value: t("fromIngredients.percent", { value: figure.percent }),
    // Curing, smoking and cooking lose weight, so only a loss past the range
    // the recipe allows is coloured.
    tone: weights.withinExpected ? "default" : "warning",
    note,
  };
}

/** The weight put in, the part that came out filled, the recipe's mark on it. */
function WeightBar({ weights }: { weights: RunWeights }) {
  const { t } = useTranslation("maker");
  const { inG, outG, expectedG } = weights;
  const scale = Math.max(inG, outG, expectedG ?? 0);
  const at = (grams: number) => `${(grams / scale) * 100}%`;
  const words = {
    in: weight(t, inG),
    out: weight(t, outG),
    expected: expectedG === null ? null : weight(t, expectedG),
  };
  return (
    <div data-testid="maker-run-weight-bar">
      <p className="sr-only">
        {words.expected === null
          ? t("finished.barText", words)
          : t("finished.barTextExpected", words)}
      </p>
      <div aria-hidden="true">
        <div className="relative h-4">
          <div
            className="absolute inset-y-0 left-0 rounded bg-amber-200"
            style={{ width: at(inG) }}
          />
          <div
            className="absolute inset-y-0 left-0 rounded-l bg-primary-600"
            style={{ width: at(outG) }}
            data-testid="maker-run-weight-out"
          />
          {expectedG !== null && (
            <div
              className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-current text-on"
              style={{ left: at(expectedG) }}
              data-testid="maker-run-weight-expected"
            />
          )}
        </div>
        <div className="mt-3 flex flex-wrap justify-between gap-x-4 text-xs">
          <span className="text-on-muted">
            {t("finished.wentIn", { weight: words.in })}
          </span>
          {words.expected !== null && (
            <span className="ml-auto text-on">
              {t("finished.recipeWeight", { weight: words.expected })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A finished run against its recipe: what came out, the weight lost on the way
 * and what one unit cost, each with the recipe's figure under it.
 */
export function RunResult({
  order,
  measured,
  isPhone,
}: {
  order: ProductionOrder;
  /** The output is a weight or a volume, so it has a loss to show. */
  measured: boolean;
  isPhone: boolean;
}) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const result = runResult(order, measured);
  const { weights } = result;
  const money = (value: string | number) =>
    formatUnitCost(value, currency, i18n.language);
  const quantity = (value: string) =>
    formatQuantityLocalized(t, value, order.output_uom_symbol);

  // A batch is planned at any size, so its plan is not the recipe's figure.
  const expected =
    result.recipeOutput !== null
      ? t("finished.inRecipe", {
          value: quantity(formatDecimalQty(String(result.recipeOutput), 2)),
        })
      : order.recipe_id
        ? plannedNote(t, order)
        : null;
  // A phone has room for two figures, so the loss stands under the output.
  let outNote = expected;
  if (isPhone && weights) {
    const figure = lossFigure(weights.percent);
    outNote = figure.gain
      ? t("finished.gainedNote", { percent: figure.percent })
      : t("finished.lostNote", { percent: figure.percent });
  }
  const unpriced = unpricedLinesOf(order).length;

  const items: StatItem[] = [
    {
      key: "out",
      label: t("finished.out"),
      value: quantity(order.actual_qty ?? "0"),
      note: outNote,
    },
    ...(weights && !isPhone ? [lossItem(t, weights)] : []),
    {
      key: "unit-cost",
      label: unitCostLabel(t, order.output_uom_symbol),
      value: result.unitCost === null ? "—" : money(result.unitCost),
      note:
        unpriced > 0
          ? t("cost.gap.perUnit", { count: unpriced })
          : result.recipeUnitCost !== null &&
            t("finished.inRecipe", { value: money(result.recipeUnitCost) }),
    },
  ];

  return (
    <div data-testid="maker-run-result">
      <StatStrip
        items={items}
        footer={
          weights && (
            <div className="space-y-2">
              <WeightBar weights={weights} />
              <WeightLeavesOut order={order} />
            </div>
          )
        }
      />
    </div>
  );
}
