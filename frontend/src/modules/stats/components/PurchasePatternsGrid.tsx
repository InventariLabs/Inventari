import { TrendingUp, PiggyBank, Calendar } from "lucide-react";
import type { PurchasePatterns } from "@/modules/stats/types/analytics";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils";
import { useMoney } from "@/hooks/useMoney";
import { categoryLabel, formatQuantityLocalized } from "@/lib/i18nHelpers";
import {
  formatMonthName,
  formatNumberLocale,
  formatPercentLocale,
} from "@/utils/formatters";

interface PurchasePatternsGridProps {
  data: PurchasePatterns;
  t: (key: string, opts?: Record<string, unknown>) => string;
  /**
   * Whether this profile shows stock value. Counts, months and quantities stay without
   * it.
   */
  showInventoryValue?: boolean;
}

export default function PurchasePatternsGrid({
  data,
  t,
  showInventoryValue = true,
}: PurchasePatternsGridProps) {
  const money = useMoney();

  return (
    <div className="space-y-5 md:space-y-8">
      {/* Recurring Products */}
      {data.top_recurring_products && data.top_recurring_products.length > 0 ? (
        <Card className="p-6 border border-transparent">
          <h2 className="row-name text-sm font-semibold text-on-muted uppercase tracking-[0.2em] mb-4 md:mb-6 ml-1 flex items-center gap-2">
            <TrendingUp size={16} />
            {t("stats:analytics.patterns.recurring")}
          </h2>
          <div className="space-y-4">
            {data.top_recurring_products.map((product, idx) => (
              <div
                key={idx}
                className="p-4 bg-surface rounded-lg border border-border"
              >
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-on break-words leading-tight">
                      {product.name}
                    </p>
                    {product.brand && (
                      <p className="text-xs text-on-secondary break-words">
                        {product.brand}
                      </p>
                    )}
                    <p className="text-xs text-on-secondary break-words">
                      {categoryLabel(
                        t,
                        product.category_code,
                        product.category,
                      )}
                    </p>
                  </div>
                  <Badge variant="secondary">
                    {product.total_purchases_last_6_months}x
                  </Badge>
                </div>
                {showInventoryValue && (
                  <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2 sm:gap-4">
                    <div>
                      <p className="mb-1 text-[10px] font-medium leading-tight text-on-muted tracking-wide break-words">
                        {t("common:analytics.patterns.avgPrice")}
                      </p>
                      <p className="text-sm font-semibold text-on">
                        {money(product.avg_price ?? 0)}
                      </p>
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-medium leading-tight text-on-muted tracking-wide break-words">
                        {t("common:analytics.patterns.totalSpent")}
                      </p>
                      <p className="text-sm font-semibold text-on">
                        {money(product.total_spent ?? 0)}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Seasonal Products */}
      {data.seasonal_products && data.seasonal_products.length > 0 ? (
        <Card className="p-6 border border-transparent">
          <h2 className="row-name text-sm font-semibold text-on-muted uppercase tracking-[0.2em] mb-4 md:mb-6 ml-1 flex items-center gap-2">
            <Calendar size={16} />
            {t("stats:analytics.patterns.seasonal")}
          </h2>
          <div className="space-y-4">
            {data.seasonal_products.map((product, idx) => (
              <div
                key={idx}
                className="p-4 bg-primary-50 border border-primary-200 dark:bg-primary-500/10 dark:border-primary-500/20 rounded-lg"
              >
                <div className="flex items-start justify-between mb-2">
                  <p className="font-semibold text-on">{product.name}</p>
                  {product.seasonality_score == null && (
                    <Badge variant="secondary">
                      {t("stats:analytics.patterns.seasonalityUnknown")}
                    </Badge>
                  )}
                </div>
                {/* Without a score there is no season to name a peak of. */}
                {product.seasonality_score != null && (
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-xs text-on-secondary mb-1">
                        {t("common:analytics.patterns.peakMonth")}
                      </p>
                      <p className="font-semibold text-on">
                        {/* "07" on the wire; any year names the month. */}
                        {formatMonthName(2000, Number(product.peak_month))}
                      </p>
                    </div>
                    {product.peak_quantity != null && (
                      <div>
                        <p className="text-xs text-on-secondary mb-1">
                          {t("common:analytics.patterns.peakQty")}
                        </p>
                        <p className="font-semibold text-on">
                          {formatQuantityLocalized(
                            t,
                            product.peak_quantity,
                            product.unit,
                          )}
                        </p>
                      </div>
                    )}
                    <div className="col-span-2">
                      <p className="text-xs text-on-secondary mb-1">
                        {t("stats:analytics.patterns.seasonalityAgainst")}
                      </p>
                      <p className="font-semibold text-on">
                        {t("stats:analytics.patterns.seasonalityMore", {
                          percent: formatPercentLocale(
                            product.seasonality_score * 100,
                            0,
                          ),
                        })}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Bulk Opportunities */}
      {data.bulk_opportunities && data.bulk_opportunities.length > 0 ? (
        <Card className="p-6 bg-amber-50 border border-amber-200 dark:bg-amber-500/10 dark:border-amber-500/20">
          <h2 className="row-name text-sm font-semibold text-on uppercase tracking-[0.2em] mb-4 md:mb-6 ml-1 flex items-center gap-2">
            <PiggyBank size={16} />
            {t("stats:analytics.patterns.bulk")}
          </h2>
          <div className="space-y-4">
            {data.bulk_opportunities.map((opp, idx) => (
              <div key={idx} className="p-4 bg-surface-card/70 rounded-lg">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <p className="font-semibold text-on">{opp.product}</p>
                    {opp.brand && (
                      <p className="text-xs text-on-secondary">{opp.brand}</p>
                    )}
                  </div>
                </div>
                <div
                  className={cn(
                    "grid grid-cols-2 gap-3 text-sm",
                    showInventoryValue && "sm:grid-cols-3",
                  )}
                >
                  <div>
                    <p className="text-xs text-on-secondary mb-1">
                      {t("common:analytics.patterns.currentPurchase")}
                    </p>
                    <p className="font-semibold text-on">
                      {formatNumberLocale(opp.current_avg_purchase_kg ?? 0, 3)}{" "}
                      kg
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-on-secondary mb-1">
                      {t("common:analytics.patterns.bulkOption")}
                    </p>
                    <p className="font-semibold text-on">
                      {formatNumberLocale(opp.bulk_option_kg ?? 0, 2)} kg
                    </p>
                  </div>
                  {showInventoryValue && (
                    <div>
                      <p className="text-xs text-on-secondary mb-1">
                        {t("common:analytics.patterns.unitPrice")}
                      </p>
                      <p className="font-semibold text-on">
                        {money(opp.unit_price_current ?? 0)}/kg
                      </p>
                    </div>
                  )}
                </div>
                {showInventoryValue && (
                  <div className="mt-3 p-3 bg-accent-50 rounded border border-accent-200 dark:bg-accent-500/10 dark:border-accent-500/20">
                    {/* on-success, not accent-600, which has only 3.5:1 contrast
                        here at 12px. */}
                    <p className="text-xs text-on-success font-medium">
                      {t("stats:analytics.patterns.potential")}:{" "}
                      <span className="text-on-success">
                        {money(opp.potential_annual_savings ?? 0)}{" "}
                        {t("common:analytics.patterns.perYear")}
                      </span>
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      ) : (
        <Card className="p-6 bg-surface border border-border">
          <h2 className="row-name text-sm font-semibold text-on-muted uppercase tracking-[0.2em] mb-4 ml-1 flex items-center gap-2">
            <PiggyBank size={16} />
            {t("stats:analytics.patterns.bulk")}
          </h2>
          <p className="text-on text-center font-medium">
            {t("stats:analytics.patterns.noBulk")}
          </p>
          <p className="mt-1 text-center text-sm text-on-muted">
            {t("stats:analytics.patterns.noBulkHint")}
          </p>
        </Card>
      )}
    </div>
  );
}
