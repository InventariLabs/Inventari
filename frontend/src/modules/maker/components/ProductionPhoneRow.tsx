import { useTranslation } from "react-i18next";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { PhoneListRow } from "@/module-sdk";
import { CostFigure } from "@/modules/maker/components/CostFigure";
import { ProductionCoverageBadge } from "@/modules/maker/components/ProductionCoverageBadge";
import { ProductionShortageSignal } from "@/modules/maker/components/ProductionShortageSignal";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { RunDayText } from "@/modules/maker/components/RunDayText";
import type { ProductionOrder } from "@/modules/maker/types/maker";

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

/**
 * One batch of the list on a phone: what is made, its number, day and state,
 * how much of it, and the cost of a completed one. The result, the recipe and
 * duplicating are on the batch's page.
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
          <CostFigure
            value={order.total_cost ?? null}
            priced={1}
            unpriced={order.uncosted_ingredients ?? 0}
          />
        ) : undefined
      }
    >
      <div className="mt-0.5 space-y-0.5 text-xs text-on-muted">
        <p className="break-words">
          {order.number && (
            <>
              <span data-testid="maker-order-number">{order.number}</span>
              {" · "}
            </>
          )}
          <RunDayText order={order} />
        </p>
        {order.output_lot_name && (
          <p className="break-words" data-testid="maker-order-batch">
            {t("productionList.card.batch", { batch: order.output_lot_name })}
          </p>
        )}
        <ProductionCoverageBadge coverage={order.coverage} />
        <ProductionShortageSignal count={order.shortage_count} />
      </div>
    </PhoneListRow>
  );
}
