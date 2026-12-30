import { TrendingUp, PiggyBank } from "lucide-react";
import type { ExpenseForecast } from "@/modules/stats/types/analytics";
import { Card } from "@/components/ui/Card";
import { StatStrip, type StatTone } from "@/module-sdk";
import { useMoney } from "@/hooks/useMoney";
import { formatPercentLocale } from "@/utils/formatters";

// Spending more is the bad direction; a steady one means nothing.
const TREND_TONE: Record<string, StatTone> = {
  increasing: "danger",
  decreasing: "success",
};

interface ExpenseForecastChartProps {
  data: ExpenseForecast;
  t: (key: string, opts?: Record<string, unknown>) => string;
  /**
   * Whether this profile shows stock value. Everything here is money or describes it,
   * so without it the section goes whole.
   */
  showInventoryValue?: boolean;
}

export default function ExpenseForecastChart({
  data,
  t,
  showInventoryValue = true,
}: ExpenseForecastChartProps) {
  const money = useMoney();
  if (!showInventoryValue) return null;

  const periodLabels: Record<string, string> = {
    week: t("dashboard.thisWeek", { ns: "common" }),
    month: t("dashboard.thisMonth", { ns: "common" }),
    quarter: t("stats:analytics.forecast.quarter"),
  };

  // Below the backend's minimum history the cards would show zeros and 0% confidence,
  // so one sentence replaces them. The waste card stays: last month's waste needs no
  // history.
  const hasEnoughHistory =
    data.trend !== "no_data" &&
    !(data.weeks_required > 0 && data.weeks_of_data < data.weeks_required);

  if (!hasEnoughHistory) {
    return (
      <div className="space-y-5 md:space-y-8">
        <Card className="p-8 border border-transparent text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-surface-raised text-on-muted">
            <TrendingUp size={24} />
          </div>
          <p className="font-semibold text-on">
            {t("stats:analytics.forecast.notEnoughData")}
          </p>
          {data.weeks_required > 0 && (
            <p className="mt-1 text-sm text-on-secondary">
              {t("stats:analytics.forecast.dataProgress", {
                have: data.weeks_of_data,
                need: data.weeks_required,
              })}
            </p>
          )}
        </Card>
        {data.waste_reduction_potential > 0 && (
          <Card className="p-6 bg-accent-50 border border-accent-200">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 bg-accent-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <PiggyBank className="text-on-success" size={24} />
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-on mb-1">
                  {t("stats:analytics.forecast.wasteReduction")}
                </h3>
                <p className="text-xl font-semibold text-accent-600">
                  {money(data.waste_reduction_potential ?? 0)}
                </p>
                <p className="text-xs text-on-secondary mt-1">
                  {t("stats:analytics.forecast.wasteReductionHint")}
                </p>
              </div>
            </div>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5 md:space-y-8">
      <StatStrip
        items={[
          {
            key: "predicted",
            label: t("stats:analytics.forecast.predicted"),
            value: money(data.predicted_spending ?? 0),
            note: (
              <>
                <span>{periodLabels[data.forecast_period]}</span>
                <span>{t("stats:analytics.forecast.basis")}</span>
              </>
            ),
          },
          {
            key: "historical",
            label: t("stats:analytics.forecast.historical"),
            value: money(data.historical_avg ?? 0),
            note: t("stats:analytics.forecast.monthlyAvg"),
          },
          {
            key: "trend",
            label: t("stats:analytics.forecast.trend"),
            value: t(`stats:analytics.forecast.trends.${data.trend}`),
            tone: TREND_TONE[data.trend],
          },
        ]}
      />

      {/* Waste Reduction Potential */}
      {data.waste_reduction_potential > 0 && (
        <Card className="p-6 bg-accent-50 border border-accent-200">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 bg-accent-100 rounded-lg flex items-center justify-center flex-shrink-0">
              <PiggyBank className="text-accent-600" size={24} />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-on mb-1">
                {t("stats:analytics.forecast.wasteReduction")}
              </h3>
              <p className="text-xl font-semibold text-accent-600">
                {money(data.waste_reduction_potential ?? 0)}
              </p>
              <p className="text-xs text-on-secondary mt-1">
                {t("stats:analytics.forecast.wasteReductionHint")}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Confidence Indicator */}
      <Card className="p-4 bg-primary-50 border border-primary-200">
        <div className="flex items-center justify-between">
          <p className="text-sm text-on-secondary font-medium">
            {t("stats:analytics.forecast.confidence")}
          </p>
          <div className="flex items-center gap-2">
            <div className="flex-1 w-24 bg-surface-card rounded-full h-2 border border-primary-200">
              <div
                className="bg-primary-500 h-full rounded-full transition-all"
                style={{ width: `${data.confidence * 100}%` }}
              />
            </div>
            <span className="text-sm font-semibold text-primary-700 dark:text-primary-500 w-8 text-right tabular-nums">
              {formatPercentLocale((data.confidence ?? 0) * 100, 0)}
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}
