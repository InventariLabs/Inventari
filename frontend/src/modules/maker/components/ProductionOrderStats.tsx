import { createContext, useContext } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Scale, TrendingUp, Coins, Calendar, Target } from "lucide-react";
import { Card } from "@/components/ui/Card";
import {
  FieldRow,
  PHONE_QUERY,
  RecordFrame,
  StatStrip,
  useMediaQuery,
  type StatItem,
} from "@/module-sdk";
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

/** On a phone a figure outside the strip is a row of a frame, not a card. */
const AsRow = createContext(false);

/**
 * One "label / value / optional note" tile, set like a `StatStrip` cell: the
 * label above in sentence case, the figure below it, both left-aligned. Kept
 * local rather than folded into `StatStrip`: a tile here carries an icon, a
 * tone chosen at the call site and a note of its own, and the tiles sit in
 * grids that show only the ones the run has. Inside `AsRow` it is one row.
 */
function StatTile({
  label,
  children,
  icon,
  valueClass = "text-on",
  valueSize = "text-xl",
  note,
  className,
}: {
  label: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
  valueClass?: string;
  valueSize?: string;
  note?: React.ReactNode;
  className?: string;
}) {
  const valueClasses = `${valueSize} font-semibold ${valueClass} mt-1 flex items-center gap-2`;
  if (useContext(AsRow)) {
    return (
      <FieldRow label={label} note={note}>
        <div className={valueClass}>{children}</div>
      </FieldRow>
    );
  }
  return (
    <Card className={`p-4${className ? ` ${className}` : ""}`}>
      <div className="text-xs text-on-muted">{label}</div>
      <div className={valueClasses}>
        {icon}
        {children}
      </div>
      {note ? <div className="text-xs text-on-muted mt-0.5">{note}</div> : null}
    </Card>
  );
}

/** The reader's word for the unit a run's output is counted in. */
function outputUnitName(t: TFunction, symbol: string | null | undefined) {
  return unitLabel(t, symbol) || t("create.needs.unitFallback");
}

/** What the run was planned to give, under the actual output. */
function plannedNote(t: TFunction, order: ProductionOrder) {
  const planned = {
    qty: formatQuantityLocalized(t, order.planned_qty, order.output_uom_symbol),
  };
  return order.from_ingredients
    ? t("fromIngredients.estimateSuffix", planned)
    : t("detail.card.plannedSuffix", planned);
}

/** What the cost tile is called: an undone run took nothing and cost nothing now. */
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
 * The lines that took stock with no recorded cost: the run's total leaves
 * them out. A draft has consumed nothing, so it has none.
 */
function unpricedLinesOf(order: ProductionOrder) {
  if (order.status === "DRAFT") return [];
  return (order.lines ?? []).filter(
    (line) =>
      line.unit_cost_snapshot === null && Number(line.consumed_qty) !== 0,
  );
}

/**
 * A run that has stopped taking stock. Its cost is what it recorded, so a
 * price set on the recipe afterwards belongs to the next run, not this one.
 */
function isClosedRun(status: string) {
  return (
    status === "COMPLETED" || status === "CANCELLED" || status === "REVERSED"
  );
}

/**
 * The lines the formula's estimate left out.
 *
 * The estimate carries its own rate for each ingredient — typed on the
 * formula, taken from the supplier or the last purchase — which need not be
 * what the stock the run drew happened to cost. It is judged by that rate:
 * an unpriced draw with a typed price is still estimated, and a priced draw
 * whose formula had no rate is not.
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

/**
 * What the formula predicted when the run closed, beside the actual cost.
 *
 * Its own component so the stats row above stays a row of tiles: the
 * presence checks and the difference sentence would otherwise each add a
 * branch to the function that lays the row out.
 */
function EstimatedCostTile({ order }: { order: ProductionOrder }) {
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
  // A total that leaves lines out is no measure against the estimate, on
  // either side: the gap would read as money saved or overspent. The gap is
  // the difference between the two totals the tile and the page show, so
  // 11,18 beside 10,24 reads 0,94 above, not a third rounding of the lines.
  const difference =
    order.total_cost === null ||
    order.total_cost === undefined ||
    unpricedLinesOf(order).length > 0 ||
    unpriced > 0
      ? null
      : Number(order.total_cost) - Number(order.estimated_total_cost);
  // Said in words, which way: a bare amount does not tell a cost above its
  // estimate from one below it.
  const differenceSentence = (amount: number): string => {
    if (Math.abs(amount) < 0.005) return t("detail.card.estimatedOnTarget");
    const money = formatMoney(Math.abs(amount), currency, i18n.language);
    return amount > 0
      ? t("detail.card.estimatedOver", { amount: money })
      : t("detail.card.estimatedUnder", { amount: money });
  };
  // An estimate built from no priced ingredient and no other cost is
  // unknown, not zero. Other costs can make it a number worth showing even
  // when every ingredient lacks a rate.
  const priced = Math.max(
    (order.lines ?? []).length - unpriced,
    Number(order.estimated_total_cost) > 0 ? 1 : 0,
  );
  const gapId = "production-estimate-gap";
  const names = unpricedLines
    .map((line) => line.child_template_name)
    .filter((name): name is string => Boolean(name));
  return (
    <StatTile
      label={t("detail.card.estimatedAtCompletion", {
        defaultValue: "Estimated at completion",
      })}
      icon={<Target size={18} />}
      note={
        difference === null ? (
          <CostGapNote
            priced={priced}
            unpriced={unpriced}
            names={names}
            id={gapId}
          />
        ) : (
          differenceSentence(difference)
        )
      }
    >
      {unpriced > 0 ? (
        <CostFigure
          value={order.estimated_total_cost}
          priced={priced}
          unpriced={unpriced}
          announce={false}
          describedBy={gapId}
        />
      ) : (
        formatMoney(order.estimated_total_cost, currency, i18n.language)
      )}
    </StatTile>
  );
}

/**
 * The day a run is about: the one it was started on while it is under way,
 * the production date once it has closed — beside the batch it put its output
 * into.
 */
function runDay(order: ProductionOrder, t: TFunction<"maker">) {
  const underWay = order.status === "IN_PROGRESS";
  const day = underWay ? order.started_on : order.production_date;
  return {
    label: underWay
      ? t("progress.startedOn")
      : t("detail.card.productionDate", { defaultValue: "Production date" }),
    value: day ? formatDate(day) : "—",
    // The batch the run put its output into, and the day it was planned
    // for when it was made on another, beside the day it made it.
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

function RunDayTile({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const { label, value, note } = runDay(order, t);
  return (
    <StatTile
      label={label}
      valueSize="text-base"
      valueClass="text-on font-medium"
      note={note}
    >
      {value}
    </StatTile>
  );
}

function CreatedTile({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  return (
    <StatTile
      label={t("detail.card.created", { defaultValue: "Created" })}
      icon={<Calendar size={14} />}
      valueSize="text-base"
      valueClass="text-on font-medium"
    >
      {formatDateTime(order.created_at)}
    </StatTile>
  );
}

/** Financial result snapshot (per-unit × actual output). */
function ResultTile({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const resultTerm = useResultTerms();
  const currency = useOrganizationCurrency();
  if (order.result_per_unit === null || order.result_per_unit === undefined) {
    return null;
  }
  return (
    <StatTile
      label={resultTerm.label}
      icon={<TrendingUp size={18} />}
      valueClass={
        Number(order.result_per_unit) >= 0 ? "text-accent-600" : "text-red-500"
      }
      note={`${resultTerm.definition} ${t("detail.card.resultPerUnit", {
        defaultValue: "({{amount}} per {{unit}})",
        unit: outputUnitName(t, order.output_uom_symbol),
        amount: formatUnitPrice(order.result_per_unit, currency, i18n.language),
      })}`}
    >
      {formatMoney(
        Number(order.result_per_unit) * Number(order.actual_qty),
        currency,
        i18n.language,
      )}
    </StatTile>
  );
}

/**
 * The per-unit cost as text: complete or no answer. A cost per kilogram built
 * from part of the recipe reads as the product's cost and is set a margin
 * against, so any ingredient without a rate leaves it at "—"; the line under
 * it names what has none.
 */
function unitCostAmount(unpriced: number, formatted: string): string {
  return unpriced > 0 ? "—" : formatted;
}

/**
 * The weight a closed run lost between what went in and what came out,
 * beside the loss its recipe expects. Losing weight is what curing, smoking
 * and cooking do, so the tile says it in plain numbers and turns amber only
 * past the range the recipe expects.
 */
function ProcessingLossTile({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const loss = order.processing_loss;
  if (!loss) return null;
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
  return (
    <StatTile
      label={
        figure.gain ? t("processingLoss.gainLabel") : t("processingLoss.label")
      }
      icon={<Scale size={18} />}
      valueClass={loss.expected ? "text-on" : "text-amber-600"}
      note={
        <>
          <span className="block">
            {t("processingLoss.weights", {
              in: weight(t, loss.weight_in_g),
              out: weight(t, loss.weight_out_g),
            })}
          </span>
          {expectedNote && <span className="block">{expectedNote}</span>}
        </>
      }
    >
      {t("fromIngredients.percent", { value: figure.percent })}
    </StatTile>
  );
}

/**
 * What a closed run from ingredients gave: this batch's yield beside the
 * recipe's, and — when the run was weighed — the weight it lost; otherwise
 * how far it came below or above the estimate, in percent and in money.
 */
function RunYieldTiles({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const run = order.from_ingredients;
  if (!run || run.batch_yield_qty == null || run.loss_percent == null) {
    return null;
  }
  // The quantity a batch is quoted at everywhere: three places, as a run's
  // planned amount and the recipe's header keep.
  const perBatch = (qty: string) =>
    formatQuantityLocalized(t, plannedYieldQty(qty), order.output_uom_symbol);
  const above = Number(run.loss_percent) < 0;
  const percent = formatQuantityValue(
    String(Math.abs(Number(run.loss_percent))),
  );
  const amount =
    run.loss_cost == null
      ? null
      : formatMoney(Math.abs(Number(run.loss_cost)), currency, i18n.language);
  let amountNote: string | undefined;
  if (amount && above) {
    amountNote = t("fromIngredients.gainedMoney", { amount });
  } else if (amount) {
    amountNote = t("fromIngredients.lostMoney", { amount });
  }
  return (
    <>
      <StatTile
        label={t("fromIngredients.batchYield")}
        icon={<Scale size={18} />}
        note={t("fromIngredients.recipeYield", {
          qty: perBatch(run.recipe_yield_qty),
        })}
      >
        {t("fromIngredients.perBatch", { qty: perBatch(run.batch_yield_qty) })}
      </StatTile>
      {order.processing_loss ? (
        <ProcessingLossTile order={order} />
      ) : (
        <StatTile
          label={
            above
              ? t("fromIngredients.aboveYield")
              : t("fromIngredients.belowYield")
          }
          icon={above ? <TrendingUp size={18} /> : <Scale size={18} />}
          valueClass={above ? "text-accent-600" : "text-on"}
          note={amountNote}
        >
          {t("fromIngredients.percent", { value: percent })}
        </StatTile>
      )}
    </>
  );
}

/**
 * How a closed run's output differed from its plan: a run from ingredients
 * reads its yield; a weighed run the weight it lost; any other run what came
 * out below or above the plan.
 */
function VarianceTiles({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  if (order.from_ingredients) return <RunYieldTiles order={order} />;
  if (order.processing_loss) return <ProcessingLossTile order={order} />;
  // Backend stores the overproduction delta as a negative number; the card
  // always shows it as a positive "+N" delta.
  const scrapQty =
    order.scrap_qty === null || order.scrap_qty === undefined
      ? null
      : Math.abs(Number(order.scrap_qty));
  if (order.overproduced) {
    return (
      <StatTile
        label={t("detail.card.overproduced", {
          defaultValue: "Overproduced",
        })}
        icon={<TrendingUp size={18} />}
        valueClass="text-accent-600"
        className="border-accent-200 bg-accent-50/50"
      >
        {scrapQty !== null && !Number.isNaN(scrapQty)
          ? `+${formatQuantityLocalized(t, scrapQty, order.output_uom_symbol)}`
          : "—"}
      </StatTile>
    );
  }
  if (!order.scrap_qty || Number(order.scrap_qty) <= 0) return null;
  return (
    <StatTile label={t("detail.card.belowPlan")} icon={<Scale size={18} />}>
      {formatQuantityLocalized(t, order.scrap_qty, order.output_uom_symbol)}
    </StatTile>
  );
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
  const isPhone = useMediaQuery(PHONE_QUERY);

  // A line whose consumed stock carried no cost adds nothing to the total,
  // so a closed run's figure is a floor until the page says which lines it
  // leaves out. A draft has consumed nothing, so it has nothing to count.
  const closedLines = order.status === "DRAFT" ? [] : (order.lines ?? []);
  const unpricedLines = unpricedLinesOf(order);
  const unpriced = unpricedLines.length;
  // A total above zero with no priced ingredient was built from the run's
  // other costs (labour, overhead): the figure is still a number worth
  // showing, so it must not be treated as a sum with nothing in it.
  const hasOtherCosts = Number(order.total_cost) > 0;
  const priced = Math.max(closedLines.length - unpriced, hasOtherCosts ? 1 : 0);
  const gapId = "production-total-gap";
  const unpricedNames = unpricedLines
    .map((line) => line.child_template_name)
    .filter(Boolean)
    .join(", ");
  const closed = isClosedRun(order.status);
  // A run in progress has no total yet: what its ingredients cost is the
  // figure it holds until it closes.
  const shownCost =
    order.status === "IN_PROGRESS" ? order.material_cost : order.total_cost;
  const costNote =
    closedLines.length > 0 && (order.unit_cost != null || unpriced > 0) ? (
      <>
        {order.unit_cost != null && (
          <span className="block">
            {t("detail.card.unitCost", {
              amount: unitCostAmount(
                unpriced,
                formatUnitCost(order.unit_cost, currency, i18n.language),
              ),
              // The number is the total divided by the run's output, whatever
              // that is counted in: a kilogram run costs so much per kilogram.
              unit: outputUnitName(t, order.output_uom_symbol),
            })}
          </span>
        )}
        {unpriced > 0 && (
          <span id={gapId} className="block text-amber-700 dark:text-amber-400">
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
        )}
      </>
    ) : undefined;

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
  // What a completed run gave, once it recorded it.
  const output =
    order.status === "COMPLETED" && order.actual_qty
      ? {
          label: t("detail.card.actualQty", { defaultValue: "Actual output" }),
          value: formatQuantityLocalized(
            t,
            order.actual_qty,
            order.output_uom_symbol,
          ),
          note: plannedNote(t, order),
        }
      : null;

  if (isPhone) {
    const figures: StatItem[] = [
      { key: "cost", label: costLabel, value: costFigure, note: costNote },
      { key: "second", ...(output ?? runDay(order, t)) },
    ];
    return (
      <>
        <StatStrip items={figures} />
        <UnshelvedCostNote order={order} />
        {/* A run under way has nothing more to compare: the page puts the
            day it was made with the rest it rarely reads. */}
        {order.status !== "IN_PROGRESS" && (
          <RecordFrame>
            <dl className="divide-y divide-border">
              <AsRow.Provider value>
                <EstimatedCostTile order={order} />
                {output && (
                  <>
                    <ResultTile order={order} />
                    <VarianceTiles order={order} />
                    <RunDayTile order={order} />
                  </>
                )}
                <CreatedTile order={order} />
              </AsRow.Provider>
            </dl>
          </RecordFrame>
        )}
      </>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatTile label={costLabel} icon={<Coins size={18} />} note={costNote}>
          {costFigure}
        </StatTile>
        <EstimatedCostTile order={order} />
        <CreatedTile order={order} />
        <RunDayTile order={order} />
        {/* Actual / scrap / overproduced stats (completed orders only) */}
        {output && (
          <>
            <StatTile
              label={output.label}
              icon={<Scale size={18} />}
              note={output.note}
            >
              {output.value}
            </StatTile>
            <ResultTile order={order} />
            <VarianceTiles order={order} />
          </>
        )}
      </div>
      <UnshelvedCostNote order={order} />
    </>
  );
}
