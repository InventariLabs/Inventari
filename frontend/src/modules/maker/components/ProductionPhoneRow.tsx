import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { PhoneListRow } from "@/module-sdk";
import { CostFigure } from "@/modules/maker/components/CostFigure";
import { NextStepLine } from "@/modules/maker/components/NextStepLine";
import { ProductionShortageSignal } from "@/modules/maker/components/ProductionShortageSignal";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { RunDayText } from "@/modules/maker/components/RunDayText";
import type {
  PlanCoverage,
  ProductionOrder,
} from "@/modules/maker/types/maker";

/** What came out of a completed batch, what is planned for any other. */
function RowSize({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const made = order.status === "COMPLETED" ? order.actual_qty : null;
  const qty = formatQuantityLocalized(
    t,
    made ?? order.planned_qty,
    order.output_uom_symbol,
  );
  return made == null && order.planned_is_estimate ? (
    <span className="text-sm">
      {t("fromIngredients.estimateSummary", { qty })}
    </span>
  ) : (
    <>{qty}</>
  );
}

const COVERAGE_COLOR: Record<PlanCoverage, string> = {
  covered: "text-accent-700",
  partial: "text-on-warning",
  short: "text-on-danger",
};

/** `ProductionCoverageBadge` in the row's quiet line. */
function CoverageText({ coverage }: { coverage: PlanCoverage }) {
  const { t } = useTranslation("maker");
  const words: Record<PlanCoverage, string> = {
    covered: t("coverage.covered"),
    partial: t("coverage.partial"),
    short: t("coverage.short"),
  };
  return (
    <span
      className={cn("font-medium", COVERAGE_COLOR[coverage])}
      data-testid="maker-order-coverage"
    >
      {words[coverage]}
    </span>
  );
}

/**
 * One row of the list on a phone. The result, the recipe and duplicating are
 * on its own page.
 */
export function ProductionPhoneRow({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const costKnown = Number(order.total_cost) > 0;
  return (
    <PhoneListRow
      data-testid="maker-order-row"
      title={order.output_template_name ?? `${order.id.slice(0, 8)}…`}
      to={`/maker/production/${order.id}`}
      badges={<ProductionStatusBadge status={order.status} />}
      value={<RowSize order={order} />}
      subValue={
        costKnown ? (
          <>
            {t("productionList.card.cost")}:{" "}
            <CostFigure
              value={order.total_cost ?? null}
              priced={1}
              unpriced={order.uncosted_ingredients ?? 0}
            />
          </>
        ) : undefined
      }
    >
      <div className="mt-0.5 space-y-0.5 text-xs text-on-muted">
        <NextStepLine order={order} />
        <p className="break-words">
          {order.number && (
            <>
              <span data-testid="maker-order-number">{order.number}</span>
              {" · "}
            </>
          )}
          <RunDayText order={order} />
          {order.coverage && (
            <>
              {" · "}
              <CoverageText coverage={order.coverage} />
            </>
          )}
        </p>
        {order.output_lot_name && (
          <p className="break-words" data-testid="maker-order-batch">
            {t("productionList.card.batch", { batch: order.output_lot_name })}
          </p>
        )}
        <ProductionShortageSignal count={order.shortage_count} brief />
      </div>
    </PhoneListRow>
  );
}
