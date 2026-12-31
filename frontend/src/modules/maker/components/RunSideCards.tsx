import { useTranslation } from "react-i18next";
import { useRecordOnPhone } from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatMoney } from "@/utils/formatters";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import { CostFigure } from "@/modules/maker/components/CostFigure";
import { WeightLeavesOut } from "@/modules/maker/components/WeightLeavesOut";
import { putInGrams } from "@/modules/maker/lib/putIn";
import { unpricedLinesOf } from "@/modules/maker/lib/runLines";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** What went into a run under way and what it has cost so far. */
function Ingredients({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const lines = order.lines ?? [];
  const unpriced = unpricedLinesOf(order);
  const gapId = "maker-run-cost-gap";
  return (
    <div className="space-y-3">
      <ul className="space-y-2 text-sm">
        {lines.map((line, index) => (
          <li
            // A run may take one ingredient on two lines.
            key={`${line.child_template_id}:${index}`}
            className="flex justify-between gap-3"
          >
            <span className="min-w-0 text-on [overflow-wrap:anywhere]">
              {line.child_template_name ?? t("create.needs.unnamed")}
              {Number(line.shortfall_qty ?? 0) > 0 && (
                <span className="block text-xs text-on-warning">
                  {t("making.wasMissing", {
                    quantity: formatQuantityLocalized(
                      t,
                      String(line.shortfall_qty),
                      line.unit,
                    ),
                  })}
                </span>
              )}
            </span>
            <span className="shrink-0 text-on-secondary tabular-nums">
              {formatQuantityLocalized(t, String(line.consumed_qty), line.unit)}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between gap-3 border-t border-border pt-3 text-sm">
        <span className="text-on-secondary">{t("making.cost")}</span>
        <span
          className="font-semibold text-on tabular-nums"
          data-testid="maker-run-cost"
        >
          {unpriced.length > 0 ? (
            <CostFigure
              value={order.material_cost ?? null}
              priced={lines.length - unpriced.length}
              unpriced={unpriced.length}
              announce={false}
              describedBy={gapId}
            />
          ) : (
            formatMoney(order.material_cost, currency, i18n.language)
          )}
        </span>
      </div>
      {unpriced.length > 0 && (
        <p id={gapId} className="text-xs text-on-warning">
          {t("detail.card.totalCostGap", {
            count: unpriced.length,
            names: unpriced
              .map((line) => line.child_template_name)
              .filter(Boolean)
              .join(", "),
          })}
        </p>
      )}
    </div>
  );
}

/** The weights of a run: what went in and what is expected to come out. */
function Weights({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const putIn = putInGrams(order);
  const rows = [
    putIn !== null && { label: t("making.wentIn"), value: weight(t, putIn) },
    {
      label: t("making.comesOut"),
      value: t("making.about", {
        time: formatQuantityLocalized(
          t,
          order.planned_qty,
          order.output_uom_symbol,
        ),
      }),
    },
  ].filter((row) => row !== false);
  return (
    <div className="space-y-2">
      <dl className="space-y-2 text-sm" data-testid="maker-run-weights">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-3">
            <dt className="text-on-secondary">{row.label}</dt>
            <dd className="text-right font-semibold text-on tabular-nums">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      {putIn !== null && <WeightLeavesOut order={order} />}
    </div>
  );
}

/**
 * Beside the steps: the weights, and the ingredients with their cost. A phone
 * keeps both behind one line that says the cost.
 */
export function RunSideCards({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const isPhone = useRecordOnPhone();
  const lines = order.lines ?? [];
  // A dash where nothing was priced: a zero would read as free to make.
  const nothingPriced =
    lines.length > 0 && unpricedLinesOf(order).length === lines.length;

  if (isPhone) {
    return (
      <Disclosure
        title={t("making.ingredientsAndCost")}
        hint={
          nothingPriced
            ? "—"
            : formatMoney(order.material_cost, currency, i18n.language)
        }
        data-testid="maker-run-side"
      >
        <Weights order={order} />
        <Ingredients order={order} />
      </Disclosure>
    );
  }
  return (
    <>
      <Card className="p-4 space-y-3">
        <h2 className="text-sm font-semibold text-on">{t("making.weights")}</h2>
        <Weights order={order} />
      </Card>
      <Card className="p-4 space-y-3">
        <h2 className="text-sm font-semibold text-on">
          {t("making.ingredients")}
        </h2>
        <Ingredients order={order} />
      </Card>
    </>
  );
}
