import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { StatStrip, type StatItem, useRecordOnPhone } from "@/module-sdk";
import { formatMoney } from "@/utils/formatters";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatDate, formatDateTime } from "@/utils/helpers";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { CostFigure } from "@/modules/maker/components/CostFigure";
import { runBatchNames } from "@/modules/maker/lib/runBatches";
import { unpricedLinesOf } from "@/modules/maker/lib/runLines";

interface ProductionOrderStatsProps {
  order: ProductionOrder;
}

/** A date stands in the strip as a value, not as a headline figure. */
function DateValue({ children }: { children: ReactNode }) {
  return <span className="text-base font-medium">{children}</span>;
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
    // The batch a ready part went into, and the planned day when it differs
    // from the day of the run.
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

/** The figures of an open run: what it costs, its day and when it was made. */
export function ProductionOrderStats({ order }: ProductionOrderStatsProps) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const isPhone = useRecordOnPhone();

  // A draft has consumed nothing yet.
  const takenLines = order.status === "DRAFT" ? [] : (order.lines ?? []);
  const unpricedLines = unpricedLinesOf(order);
  const unpriced = unpricedLines.length;
  // A total above zero with no priced ingredient comes from labour and
  // overhead, so it is still a number worth showing.
  const hasOtherCosts = Number(order.total_cost) > 0;
  const priced = Math.max(takenLines.length - unpriced, hasOtherCosts ? 1 : 0);
  const gapId = "production-total-gap";
  // A run in progress has no total yet, only what its ingredients cost.
  const underWay = order.status === "IN_PROGRESS";
  const shownCost = underWay ? order.material_cost : order.total_cost;
  // A consumed line with no cost adds nothing to the sum, so the figure is a
  // floor until the page names those lines.
  const gapNote = unpriced > 0 && (
    <span
      id={gapId}
      className="block text-xs text-amber-700 dark:text-amber-400"
    >
      {t("detail.card.totalCostGap", {
        count: unpriced,
        names: unpricedLines
          .map((line) => line.child_template_name)
          .filter(Boolean)
          .join(", "),
      })}
    </span>
  );

  const cost: StatItem = {
    key: "cost",
    label: underWay
      ? t("detail.card.takenSoFar")
      : t("detail.card.totalCostAfterClosing", {
          defaultValue: "Total cost after closing",
        }),
    value:
      takenLines.length > 0 ? (
        <CostFigure
          value={shownCost ?? null}
          priced={priced}
          unpriced={unpriced}
          announce={false}
          describedBy={gapId}
        />
      ) : (
        formatMoney(shownCost, currency, i18n.language)
      ),
  };
  const day = runDay(order, t);

  if (isPhone) {
    return (
      // Names every ingredient without a cost: in half the strip's width it
      // would push the materials off the screen.
      <div className="space-y-2">
        <StatStrip items={[cost, { key: "day", ...day }]} />
        {gapNote}
      </div>
    );
  }

  return (
    <StatStrip
      items={[
        { ...cost, note: gapNote || undefined },
        { key: "day", ...day, value: <DateValue>{day.value}</DateValue> },
        {
          key: "created",
          label: t("detail.card.created", { defaultValue: "Created" }),
          value: <DateValue>{formatDateTime(order.created_at)}</DateValue>,
        },
      ]}
    />
  );
}
