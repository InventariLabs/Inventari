import { useTranslation } from "react-i18next";
import { useIsHomeProfile } from "@/module-sdk";
import { useMoney } from "@/hooks/useMoney";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatQuantityLocale } from "@/utils/formatters";
import type { ItemAggregates } from "@/types";

type Props = {
  aggregates: ItemAggregates | undefined;
};

/**
 * Sums over the whole filtered set, from /items/aggregates with the list's filters, not
 * over the page on screen.
 *
 * A zero weight or value hides its figure; the count always shows. Weight and volume
 * are summed apart, each under its own unit.
 *
 * Value comes from the cost ledger, as "Stock on a date" and statistics read it. A
 * filtered view has no ledger figure (layers know products, not shelves), and the
 * footer says so. Rows that could not be priced are named beside the figure.
 *
 * A profile hiding stock value (`show_inventory_value`) drops the explanations too.
 */
export default function ItemsTotalsFooter({ aggregates }: Props) {
  const { t } = useTranslation("items");
  const money = useMoney();
  const orgCurrency = useOrganizationCurrency();
  const showInventoryValue = useShowInventoryValue();
  // A per-product list counts products.
  const perProduct = useIsHomeProfile();

  if (!aggregates || aggregates.count === 0) return null;
  // The switch, not the API, decides whether value is offered. The
  // withheld-under-filter note has its own condition.
  const totalValue = showInventoryValue ? aggregates.total_value : null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 px-3 sm:px-4 py-2.5 bg-surface-card rounded-xl border border-border">
      <span className="text-[10px] font-medium uppercase tracking-widest text-on-muted mr-auto">
        {t("totals.label")}
      </span>
      <span className="text-sm text-on-secondary tabular-nums">
        {perProduct
          ? t("packs.products", { count: aggregates.product_count })
          : t("totals.positions", { count: aggregates.count })}
      </span>
      {(aggregates.counted_units ?? []).map((unit) => (
        <span
          key={unit.uom_symbol}
          className="text-sm text-on-secondary tabular-nums"
        >
          {formatQuantityLocalized(t, unit.quantity, unit.uom_symbol)}
        </span>
      ))}
      {aggregates.total_weight > 0 && (
        <span className="text-sm text-on-secondary tabular-nums">
          {t("totals.weight", {
            weight: formatQuantityLocale(aggregates.total_weight),
          })}
        </span>
      )}
      {aggregates.total_volume > 0 && (
        <span className="text-sm text-on-secondary tabular-nums">
          {t("totals.volume", {
            volume: formatQuantityLocale(aggregates.total_volume),
          })}
        </span>
      )}
      {showInventoryValue && totalValue == null && (
        <span className="basis-full text-right text-xs text-on-muted">
          {t("totals.valueUnavailableUnderFilter")}
        </span>
      )}
      {totalValue != null && totalValue > 0 && (
        <span className="text-sm font-medium text-on tabular-nums">
          {money(totalValue)}
        </span>
      )}
      {totalValue != null && aggregates.unpriced_count > 0 && (
        <span className="basis-full text-right text-xs text-on-muted">
          {t("totals.unpriced", { count: aggregates.unpriced_count })}
        </span>
      )}
      {showInventoryValue && (aggregates.excluded_currency_count ?? 0) > 0 && (
        <span className="basis-full text-right text-xs text-on-muted">
          {t("totals.excludedCurrency", {
            count: aggregates.excluded_currency_count,
            currencies: (aggregates.excluded_currencies ?? []).join(", "),
            currency: orgCurrency ?? "",
          })}
        </span>
      )}
      {totalValue != null && aggregates.excludes_module_items && (
        <span className="basis-full text-right text-xs text-on-muted">
          {t("totals.moduleSlice")}
        </span>
      )}
      {totalValue != null && aggregates.excludes_unlisted_layers && (
        <span className="basis-full text-right text-xs text-on-muted">
          {t("totals.unlistedLayers")}
        </span>
      )}
    </div>
  );
}
