import { TrendingUp, PiggyBank } from "lucide-react";
import { StatStrip } from "@/module-sdk";
import type {
  CostAnalysis,
  CategoryCostItem,
  MonthlyTrendItem,
  SavingsOpportunity,
} from "@/modules/stats/types/analytics";
import { TranslateFn } from "@/types/i18n";
import { useMoney } from "@/hooks/useMoney";
import { formatMonthName, formatPercentLocale } from "@/utils/formatters";
import { categoryLabel } from "@/lib/i18nHelpers";

/** A trend bucket ("2026-07") as the reader's language names the month. */
function monthLabel(bucket: string): string {
  const [year, month] = bucket.split("-").map(Number);
  return `${formatMonthName(year, month)} ${year}`;
}

type Props = {
  t: TranslateFn;
  costAnalysis: CostAnalysis;
  /**
   * Whether this profile shows stock value (off by default for a home). Every figure
   * here is money, so without it the section goes whole.
   */
  showInventoryValue?: boolean;
  /**
   * Nobody priced anything: a sum of no prices is unknown, not zero, as in the health
   * card.
   */
  valueUnknown?: boolean;
};

export function StatsCostAnalysis({
  t,
  costAnalysis,
  showInventoryValue = true,
  valueUnknown = false,
}: Props) {
  const money = useMoney();
  if (!showInventoryValue) return null;
  // An outflow is priced when it happens. For a window from before the ledger kept that
  // price it is unknown, and 0.00 would claim nothing was wasted.
  const unknown = "—";
  const spent = (amount: number | null | undefined, unpriced = false) =>
    !amount && (valueUnknown || unpriced) ? unknown : money(amount ?? 0);
  // The spent total comes from the valuation ledger, the category rows from each
  // record's purchase price, so a row can read 0.00 under a non-zero total; the source
  // is named beside the breakdown. The keys stay inline in the JSX: through a variable
  // the i18n gate would count them as orphans.
  const rowsSource =
    costAnalysis.top_expensive_categories?.[0]?.value_source ?? null;

  return (
    <div className="space-y-6 md:space-y-10 pt-10 border-t border-border">
      <div className="px-1">
        <h2 className="text-lg md:text-xl font-semibold text-on">
          {t("stats:costAnalysis.title")}
        </h2>
        <p className="text-sm text-on-muted">
          {t("stats:costAnalysis.subtitle")}
        </p>
      </div>

      <StatStrip
        items={[
          {
            key: "spent",
            label: t("stats:costAnalysis.spent"),
            value: spent(costAnalysis.total_spent),
            // Prices in another currency cannot be added in, so say how many
            // were left out.
            note: (costAnalysis.excluded_other_currency_count ?? 0) > 0 && (
              <span className="text-on-warning">
                {t("stats:costAnalysis.excludedOtherCurrency", {
                  count: costAnalysis.excluded_other_currency_count,
                })}
              </span>
            ),
          },
          {
            key: "wasted",
            label: t("stats:costAnalysis.wasted"),
            value:
              costAnalysis.total_wasted === null
                ? unknown
                : money(costAnalysis.total_wasted),
            note:
              costAnalysis.total_wasted === null &&
              t("stats:costAnalysis.notValuedYet"),
          },
          {
            key: "waste",
            label: t("stats:costAnalysis.waste"),
            value:
              costAnalysis.waste_value_percentage === null
                ? unknown
                : // Off the wire, already rounded to two places; the figure
                  // keeps one decimal and takes the reader's own mark.
                  formatPercentLocale(costAnalysis.waste_value_percentage, 1),
          },
          {
            key: "savings",
            label: t("stats:costAnalysis.savings", {
              count: costAnalysis.savings_opportunities.length,
            }),
            value: costAnalysis.savings_opportunities.length,
          },
        ]}
      />

      {costAnalysis.top_expensive_categories &&
        costAnalysis.top_expensive_categories.length > 0 && (
          <div className="bg-surface-card rounded-xl p-6 shadow-sm border">
            <h3 className="text-sm md:text-lg font-semibold text-on mb-2">
              {t("stats:costAnalysis.topCategories")}
            </h3>
            {rowsSource === "purchase_price" && (
              <p className="text-xs text-on-secondary mb-4">
                {t("stats:costAnalysis.categoriesPricedFromRecords")}
              </p>
            )}
            {rowsSource === "valuation_layers" && (
              <p className="text-xs text-on-secondary mb-4">
                {t("stats:costAnalysis.categoriesPricedFromLedger")}
              </p>
            )}
            <div className="space-y-4">
              {costAnalysis.top_expensive_categories.map(
                (cat: CategoryCostItem, idx: number) => (
                  <div key={idx}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium text-on-secondary">
                        {categoryLabel(t, cat.category_code, cat.category_name)}
                      </span>
                      <span className="text-sm text-on-secondary">
                        {spent(cat.total_spent, (cat.unpriced_count ?? 0) > 0)}
                      </span>
                    </div>
                    <div className="w-full bg-surface-inset rounded-full h-3">
                      <div
                        className="bg-accent-500 h-3 rounded-full transition-all"
                        style={{
                          width: `${Math.min((cat.total_spent / (costAnalysis.total_spent || 1)) * 100, 100)}%`,
                        }}
                      />
                    </div>
                    {/* A record without a purchase price counts here but adds zero,
                        so a bare 0.00 would read as "nothing was spent". */}
                    {(cat.unpriced_count ?? 0) > 0 && (
                      <p className="text-xs text-on-muted mt-1">
                        {t("stats:costAnalysis.categoryUnpriced", {
                          count: cat.unpriced_count,
                        })}
                      </p>
                    )}
                  </div>
                ),
              )}
            </div>
          </div>
        )}

      {costAnalysis.savings_opportunities &&
        costAnalysis.savings_opportunities.length > 0 && (
          <div className="bg-surface-card rounded-xl p-6 shadow-sm border">
            <h3 className="text-sm md:text-lg font-semibold text-on mb-4 flex items-center gap-2">
              <PiggyBank size={20} />
              {t("stats:costAnalysis.savingsOpportunities")}
            </h3>
            <div className="space-y-3">
              {costAnalysis.savings_opportunities.map(
                (opp: SavingsOpportunity, idx: number) => (
                  <div
                    key={idx}
                    className="p-4 bg-amber-50 border border-amber-200 rounded-lg"
                  >
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <p className="font-medium text-on">
                          {opp.product_name}
                        </p>
                        <p className="text-sm text-on-secondary">
                          {categoryLabel(
                            t,
                            opp.category_code,
                            opp.category_name,
                          )}
                        </p>
                      </div>
                      <span className="text-red-600 font-medium">
                        -{money(opp.wasted_amount ?? 0)}
                      </span>
                    </div>
                    <p className="text-sm text-on-secondary">
                      {/* Translated here: the API's own sentence is English. */}
                      {t("stats:costAnalysis.savingsHint")}
                    </p>
                  </div>
                ),
              )}
            </div>
          </div>
        )}

      {costAnalysis.monthly_trend && costAnalysis.monthly_trend.length > 0 && (
        <div className="bg-surface-card rounded-xl p-6 shadow-sm border">
          <h3 className="text-sm md:text-lg font-semibold text-on mb-4 flex items-center gap-2">
            <TrendingUp size={20} />
            {t("stats:costAnalysis.monthlyTrend")}
          </h3>
          <StatStrip
            items={costAnalysis.monthly_trend.map(
              (month: MonthlyTrendItem) => ({
                key: month.month,
                label: monthLabel(month.month),
                value: spent(month.spent),
                note: month.wasted > 0 && (
                  <span className="text-on-danger">-{money(month.wasted)}</span>
                ),
              }),
            )}
          />
        </div>
      )}
    </div>
  );
}
