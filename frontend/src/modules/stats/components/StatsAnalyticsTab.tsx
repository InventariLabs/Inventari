import { QueryError } from "@/components/ui/QueryResult";
import { Card } from "@/components/ui/Card";
import { useTranslation } from "react-i18next";
import StatsSpinner from "./StatsSpinner";
import type { useAnalyticsSections } from "../hooks/useAnalyticsSections";
import type { useStatsHeadline } from "../hooks/useStats";
import RotationAnalysisCard from "./RotationAnalysisCard";
import SmartAlertsPanel from "./SmartAlertsPanel";
import NoAlertsCard from "./NoAlertsCard";
import ExpenseForecastChart from "./ExpenseForecastChart";
import PurchasePatternsGrid from "./PurchasePatternsGrid";

/** A section that answered with nothing to show. */
function EmptySection({ message }: { message: string }) {
  return (
    <Card className="p-8 text-center border-border">
      <p className="text-on-secondary font-medium">{message}</p>
    </Card>
  );
}

type Props = {
  analytics: ReturnType<typeof useAnalyticsSections>;
  headline: ReturnType<typeof useStatsHeadline>["data"];
  showInventoryValue: boolean;
};

export default function StatsAnalyticsTab({
  analytics,
  headline,
  showInventoryValue,
}: Props) {
  const { rotation, alerts, forecast, patterns, failures } = analytics;
  const { t } = useTranslation(["stats", "common"]);

  return (
    <div className="space-y-5 md:space-y-8 animate-in fade-in duration-500">
      {(rotation.isLoading ||
        alerts.isLoading ||
        forecast.isLoading ||
        patterns.isLoading) && <StatsSpinner />}

      {failures.map((failure) => (
        <QueryError
          key={failure.key}
          error={failure.error}
          message={failure.message}
          onRetry={failure.onRetry}
        />
      ))}

      {alerts.data && alerts.data.alerts && alerts.data.alerts.length > 0 ? (
        <SmartAlertsPanel alerts={alerts.data} t={t} />
      ) : !alerts.isLoading && !alerts.error && headline ? (
        <NoAlertsCard
          totalItems={headline.overview.total_items}
          lowStockCount={headline.counts.low_stock}
        />
      ) : null}

      {rotation.data ? (
        <RotationAnalysisCard
          data={rotation.data}
          t={t}
          showInventoryValue={showInventoryValue}
        />
      ) : !rotation.isLoading && !rotation.error ? (
        <EmptySection message={t("analytics.rotation.noData")} />
      ) : null}

      {forecast.data ? (
        <ExpenseForecastChart
          data={forecast.data}
          t={t}
          showInventoryValue={showInventoryValue}
        />
      ) : !forecast.isLoading && !forecast.error ? (
        <EmptySection message={t("analytics.forecast.noData")} />
      ) : null}

      {patterns.data ? (
        <PurchasePatternsGrid
          data={patterns.data}
          t={t}
          showInventoryValue={showInventoryValue}
        />
      ) : !patterns.isLoading && !patterns.error ? (
        <EmptySection message={t("analytics.patterns.noPatterns")} />
      ) : null}
    </div>
  );
}
