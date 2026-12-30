import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  FieldRow,
  RecordFrame,
  StatStrip,
  type StatItem,
  type StatTone,
  useRecordOnPhone,
} from "@/module-sdk";
import { isClosedRun } from "@/modules/maker/lib/closedRun";
import {
  formatDecimalQty,
  formatMoney,
  formatQuantityValue,
  formatUnitPrice,
} from "@/utils/formatters";
import { formatUnitCost } from "@/hooks/useMoney";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatDate, formatDateTime } from "@/utils/helpers";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { useResultTerms } from "@/modules/maker/hooks/useResultTerms";
import { CostFigure, CostGapNote } from "@/modules/maker/components/CostFigure";
import { runBatchNames } from "@/modules/maker/lib/runBatches";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import { weight } from "@/modules/maker/lib/weight";
import { lossFigure } from "@/modules/maker/lib/lossFigure";

interface ProductionOrderStatsProps {
  order: ProductionOrder;
}

/** The figure's colour where it stands as a row's value on a phone. */
const ROW_TONE: Partial<Record<StatTone, string>> = {
  success: "text-on-success",
  warning: "text-on-warning",
  danger: "text-on-danger",
};

/** A date stands in the strip as a value, not as a headline figure. */
function DateValue({ children }: { children: ReactNode }) {
  return <span className="text-base font-medium">{children}</span>;
}

/** The reader's word for the unit a run's output is counted in. */
function outputUnitName(t: TFunction, symbol: string | null | undefined) {
  return unitLabel(t, symbol) || t("create.needs.unitFallback");
}

function plannedNote(t: TFunction, order: ProductionOrder) {
  const planned = {
    qty: formatQuantityLocalized(t, order.planned_qty, order.output_uom_symbol),
  };
  return order.from_ingredients
    ? t("fromIngredients.estimateSuffix", planned)
    : t("detail.card.plannedSuffix", planned);
}

/** What a closed run made; null while there is no output. */
function runOutput(t: TFunction<"maker">, order: ProductionOrder) {
  if (order.status !== "COMPLETED" || !order.actual_qty) return null;
  return {
    label: t("detail.card.actualQty", { defaultValue: "Actual output" }),
    value: formatQuantityLocalized(
      t,
      order.actual_qty,
      order.output_uom_symbol,
    ),
    note: plannedNote(t, order),
  };
}

/** An undone run took nothing and cost nothing now, so its tile is renamed. */
function totalCostLabel(status: string, t: TFunction): string {
  if (status === "DRAFT") {
    return t("detail.card.totalCostAfterClosing", {
      defaultValue: "Total cost after closing",
    });
  }
  if (status === "IN_PROGRESS") {
    return t("detail.card.takenSoFar");
  }
  if (status === "REVERSED") {
    return t("detail.card.totalCostUndone", {
      defaultValue: "Cost before the batch was undone",
    });
  }
  return t("detail.card.totalCost", { defaultValue: "Total cost" });
}

/**
 * The lines that took stock with no recorded cost, which the run's total leaves
 * out. A draft has consumed nothing, so it has none.
 */
function unpricedLinesOf(order: ProductionOrder) {
  if (order.status === "DRAFT") return [];
  return (order.lines ?? []).filter(
    (line) =>
      line.unit_cost_snapshot === null && Number(line.consumed_qty) !== 0,
  );
}

/**
 * The lines the formula's estimate left out. Judged by the estimate's own rate
 * (typed, supplier's or last purchase): an unpriced draw with a typed price is
 * still estimated, and a priced draw whose formula had no rate is not.
 */
function estimatedUnpricedLinesOf(order: ProductionOrder) {
  if (order.status === "DRAFT") return [];
  return (order.lines ?? []).filter(
    (line) =>
      (line.estimated_unit_cost_snapshot === null ||
        line.estimated_unit_cost_snapshot === undefined) &&
      (line.estimated_qty === null ||
        line.estimated_qty === undefined ||
        Number(line.estimated_qty) !== 0),
  );
}

/** What the formula predicted when the run closed, beside the actual cost. */
function useEstimatedCost(order: ProductionOrder): StatItem | null {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  if (
    order.estimated_total_cost === null ||
    order.estimated_total_cost === undefined
  ) {
    return null;
  }
  const unpricedLines = estimatedUnpricedLinesOf(order);
  const unpriced = unpricedLines.length;
  // A total that leaves lines out is no measure against the estimate, on either
  // side. The gap is the difference of the two totals shown, so 11,18 beside
  // 10,24 reads 0,94, not a third rounding of the lines.
  const difference =
    order.total_cost === null ||
    order.total_cost === undefined ||
    unpricedLinesOf(order).length > 0 ||
    unpriced > 0
      ? null
      : Number(order.total_cost) - Number(order.estimated_total_cost);
  // A bare amount does not tell a cost above its estimate from one below it.
  const differenceSentence = (amount: number): string => {
    if (Math.abs(amount) < 0.005) return t("detail.card.estimatedOnTarget");
    const money = formatMoney(Math.abs(amount), currency, i18n.language);
    return amount > 0
      ? t("detail.card.estimatedOver", { amount: money })
      : t("detail.card.estimatedUnder", { amount: money });
  };
  // An estimate with no priced ingredient and no other cost is unknown, not
  // zero. Other costs make it worth showing even when every ingredient lacks a
  // rate.
  const priced = Math.max(
    (order.lines ?? []).length - unpriced,
    Number(order.estimated_total_cost) > 0 ? 1 : 0,
  );
  const gapId = "production-estimate-gap";
  const names = unpricedLines
    .map((line) => line.child_template_name)
    .filter((name): name is string => Boolean(name));
  return {
    key: "estimated",
    label: t("detail.card.estimatedAtCompletion", {
      defaultValue: "Estimated at completion",
    }),
    value:
      unpriced > 0 ? (
        <CostFigure
          value={order.estimated_total_cost}
          priced={priced}
          unpriced={unpriced}
          announce={false}
          describedBy={gapId}
        />
      ) : (
        formatMoney(order.estimated_total_cost, currency, i18n.language)
      ),
    note:
      difference === null ? (
        <CostGapNote
          priced={priced}
          unpriced={unpriced}
          names={names}
          id={gapId}
        />
      ) : (
        differenceSentence(difference)
      ),
  };
}

/**
 * The day a run is about: its start while it is under way, else its production
 * date.
 */
function runDay(order: ProductionOrder, t: TFunction<"maker">) {
  const underWay = order.status === "IN_PROGRESS";
  const day = underWay ? order.started_on : order.production_date;
  return {
    label: underWay
      ? t("progress.startedOn")
      : t("detail.card.productionDate", { defaultValue: "Production date" }),
    value: day ? formatDate(day) : "—",
    // The batch the output went into, and the planned day when it differs from
    // the day it was made.
    note:
      [
        order.planned_for &&
          `${t("detail.card.plannedFor")}: ${formatDate(order.planned_for)}`,
        runBatchNames(order) &&
          `${t("detail.card.outputLot")}: ${runBatchNames(order)}`,
      ]
        .filter(Boolean)
        .join(" · ") || undefined,
  };
}

/** Financial result snapshot (per-unit × actual output). */
function useRunResult(order: ProductionOrder): StatItem | null {
  const { t, i18n } = useTranslation("maker");
  const resultTerm = useResultTerms();
  const currency = useOrganizationCurrency();
  if (order.result_per_unit === null || order.result_per_unit === undefined) {
    return null;
  }
  return {
    key: "result",
    label: resultTerm.label,
    value: formatMoney(
      Number(order.result_per_unit) * Number(order.actual_qty),
      currency,
      i18n.language,
    ),
    tone: Number(order.result_per_unit) >= 0 ? "success" : "danger",
    note: `${resultTerm.definition} ${t("detail.card.resultPerUnit", {
      defaultValue: "({{amount}} per {{unit}})",
      unit: outputUnitName(t, order.output_uom_symbol),
      amount: formatUnitPrice(order.result_per_unit, currency, i18n.language),
    })}`,
  };
}

/**
 * A cost per kilogram built from part of the recipe reads as the product's
 * cost, so any ingredient without a rate leaves it at "—"; the line under it
 * names what has none.
 */
function unitCostAmount(unpriced: number, formatted: string): string {
  return unpriced > 0 ? "—" : formatted;
}

/**
 * The weight a closed run lost between what went in and what came out, beside
 * the loss its recipe expects. Curing, smoking and cooking lose weight, so the
 * figure turns amber only past the expected range.
 */
function processingLoss(
  t: TFunction<"maker">,
  loss: NonNullable<ProductionOrder["processing_loss"]>,
): StatItem {
  const expected =
    loss.expected_percent == null
      ? null
      : formatQuantityValue(formatDecimalQty(loss.expected_percent, 1));
  const figure = lossFigure(loss.percent);
  let expectedNote: string | null = null;
  if (expected !== null && figure.gain) {
    expectedNote = t("processingLoss.expectedLoss", { percent: expected });
  } else if (expected !== null) {
    expectedNote = loss.expected
      ? t("processingLoss.expected", { percent: expected })
      : t("processingLoss.aboveExpected", { percent: expected });
  }
  return {
    key: "loss",
    label: figure.gain
      ? t("processingLoss.gainLabel")
      : t("processingLoss.label"),
    value: t("fromIngredients.percent", { value: figure.percent }),
    tone: loss.expected ? "default" : "warning",
    note: (
      <>
        <span className="block">
          {t("processingLoss.weights", {
            in: weight(t, loss.weight_in_g),
            out: weight(t, loss.weight_out_g),
          })}
        </span>
        {expectedNote && <span className="block">{expectedNote}</span>}
      </>
    ),
  };
}

/**
 * What a closed run from ingredients gave: its yield beside the recipe's and
 * the weight it lost when weighed, otherwise how far it came below or above the
 * estimate, in percent and in money.
 */
function runYield(
  t: TFunction<"maker">,
  order: ProductionOrder,
  money: (amount: number) => string,
): StatItem[] {
  const run = order.from_ingredients;
  if (!run || run.batch_yield_qty == null || run.loss_percent == null) {
    return [];
  }
  // Three places, as a run's planned amount and the recipe's header keep.
  const perBatch = (qty: string) =>
    formatQuantityLocalized(t, plannedYieldQty(qty), order.output_uom_symbol);
  const above = Number(run.loss_percent) < 0;
  const percent = formatQuantityValue(
    String(Math.abs(Number(run.loss_percent))),
  );
  const amount =
    run.loss_cost == null ? null : money(Math.abs(Number(run.loss_cost)));
  let amountNote: string | undefined;
  if (amount && above) {
    amountNote = t("fromIngredients.gainedMoney", { amount });
  } else if (amount) {
    amountNote = t("fromIngredients.lostMoney", { amount });
  }
  return [
    {
      key: "yield",
      label: t("fromIngredients.batchYield"),
      value: t("fromIngredients.perBatch", {
        qty: perBatch(run.batch_yield_qty),
      }),
      note: t("fromIngredients.recipeYield", {
        qty: perBatch(run.recipe_yield_qty),
      }),
    },
    order.processing_loss
      ? processingLoss(t, order.processing_loss)
      : {
          key: "yield-gap",
          label: above
            ? t("fromIngredients.aboveYield")
            : t("fromIngredients.belowYield"),
          value: t("fromIngredients.percent", { value: percent }),
          tone: above ? "success" : "default",
          note: amountNote,
        },
  ];
}

/**
 * How a closed run's output differed from its plan: a run from ingredients
 * reads its yield, a weighed run the weight it lost, any other what came out
 * below or above the plan.
 */
function useVariance(order: ProductionOrder): StatItem[] {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  if (order.from_ingredients) {
    return runYield(t, order, (amount) =>
      formatMoney(amount, currency, i18n.language),
    );
  }
  if (order.processing_loss) return [processingLoss(t, order.processing_loss)];
  // The backend stores the overproduction delta as a negative number; the
  // screen shows "+N".
  const scrapQty =
    order.scrap_qty === null || order.scrap_qty === undefined
      ? null
      : Math.abs(Number(order.scrap_qty));
  if (order.overproduced) {
    return [
      {
        key: "overproduced",
        label: t("detail.card.overproduced", { defaultValue: "Overproduced" }),
        value:
          scrapQty !== null && !Number.isNaN(scrapQty)
            ? `+${formatQuantityLocalized(t, scrapQty, order.output_uom_symbol)}`
            : "—",
        tone: "success",
      },
    ];
  }
  if (!order.scrap_qty || Number(order.scrap_qty) <= 0) return [];
  return [
    {
      key: "below-plan",
      label: t("detail.card.belowPlan"),
      value: formatQuantityLocalized(
        t,
        order.scrap_qty,
        order.output_uom_symbol,
      ),
    },
  ];
}

/**
 * The part of a closed run's cost whose output left the shelf before it
 * closed — or, when the finish lowered the cost, what that output took above it.
 */
function UnshelvedCostNote({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const amount = Number(order.unshelved_cost ?? 0);
  if (amount === 0) return null;
  const shown = formatMoney(Math.abs(amount), currency, i18n.language);
  return (
    <p className="text-sm text-amber-700 dark:text-amber-400">
      {amount > 0
        ? t("detail.card.unshelvedCost", { amount: shown })
        : t("detail.card.unshelvedValue", { amount: shown })}
    </p>
  );
}

export function ProductionOrderStats({ order }: ProductionOrderStatsProps) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const isPhone = useRecordOnPhone();
  const estimated = useEstimatedCost(order);
  const result = useRunResult(order);
  const variance = useVariance(order);

  // A consumed line with no cost adds nothing to the total, so a closed run's
  // figure is a floor until the page names those lines. A draft has consumed
  // nothing.
  const closedLines = order.status === "DRAFT" ? [] : (order.lines ?? []);
  const unpricedLines = unpricedLinesOf(order);
  const unpriced = unpricedLines.length;
  // A total above zero with no priced ingredient comes from labour and
  // overhead, so it is still a number worth showing.
  const hasOtherCosts = Number(order.total_cost) > 0;
  const priced = Math.max(closedLines.length - unpriced, hasOtherCosts ? 1 : 0);
  const gapId = "production-total-gap";
  const unpricedNames = unpricedLines
    .map((line) => line.child_template_name)
    .filter(Boolean)
    .join(", ");
  const closed = isClosedRun(order.status);
  // A run in progress has no total yet, only what its ingredients cost.
  const shownCost =
    order.status === "IN_PROGRESS" ? order.material_cost : order.total_cost;
  const unitCostNote = closedLines.length > 0 && order.unit_cost != null && (
    <span className="block">
      {t("detail.card.unitCost", {
        amount: unitCostAmount(
          unpriced,
          formatUnitCost(order.unit_cost, currency, i18n.language),
        ),
        // Per the unit the run's output is counted in.
        unit: outputUnitName(t, order.output_uom_symbol),
      })}
    </span>
  );
  const gapNote = unpriced > 0 && (
    <span
      id={gapId}
      className="block text-xs text-amber-700 dark:text-amber-400"
    >
      {closed
        ? t("detail.card.closedRunCostGap", {
            count: unpriced,
            names: unpricedNames,
          })
        : t("detail.card.totalCostGap", {
            count: unpriced,
            names: unpricedNames,
          })}
    </span>
  );

  const costLabel = totalCostLabel(order.status, t);
  const costFigure =
    closedLines.length > 0 ? (
      <CostFigure
        value={shownCost ?? null}
        priced={priced}
        unpriced={unpriced}
        announce={false}
        describedBy={gapId}
      />
    ) : (
      formatMoney(shownCost, currency, i18n.language)
    );
  const output = runOutput(t, order);

  // What the run gave, once there is an output to compare.
  const outcome = output ? [result, ...variance] : [];
  const day = runDay(order, t);
  const created = {
    key: "created",
    label: t("detail.card.created", { defaultValue: "Created" }),
    value: formatDateTime(order.created_at),
  };
  const present = (items: (StatItem | null)[]) =>
    items.filter((item): item is StatItem => item !== null);

  if (isPhone) {
    const figures: StatItem[] = [
      { key: "cost", label: costLabel, value: costFigure, note: unitCostNote },
      { key: "second", ...(output ?? day) },
    ];
    const rows = present([
      estimated,
      ...outcome,
      output && { key: "day", ...day },
      created,
    ]);
    return (
      <>
        {/* Names every ingredient without a cost: in half the strip's width it
            would push the materials off the screen. */}
        <div className="space-y-2">
          <StatStrip items={figures} />
          {gapNote}
        </div>
        <UnshelvedCostNote order={order} />
        {/* An open run has nothing to compare yet: the page puts its day with
            the rest it rarely reads. */}
        {closed && (
          <RecordFrame>
            <dl className="divide-y divide-border">
              {rows.map(({ key, label, value, tone, note }) => (
                <FieldRow key={key} label={label} note={note}>
                  <div className={tone && ROW_TONE[tone]}>{value}</div>
                </FieldRow>
              ))}
            </dl>
          </RecordFrame>
        )}
      </>
    );
  }

  const figures = present([
    {
      key: "cost",
      label: costLabel,
      value: costFigure,
      note: (unitCostNote || gapNote) && (
        <>
          {unitCostNote}
          {gapNote}
        </>
      ),
    },
    estimated,
    output && { key: "output", ...output },
    ...outcome,
    { key: "day", ...day, value: <DateValue>{day.value}</DateValue> },
    { ...created, value: <DateValue>{created.value}</DateValue> },
  ]);
  return (
    <>
      <StatStrip items={figures} />
      <UnshelvedCostNote order={order} />
    </>
  );
}
