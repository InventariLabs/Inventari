import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { StatsSectionFailure } from "../components/StatsOverviewTab";
import {
  useRotationAnalysis,
  useSmartAlerts,
  useExpenseForecast,
  usePurchasePatterns,
} from "./useStats";

/** The analytics tab's four queries, and one failure per section that did not arrive. */
export function useAnalyticsSections(enabled: boolean) {
  const { t } = useTranslation(["stats", "common"]);
  const rotation = useRotationAnalysis(enabled);
  const alerts = useSmartAlerts(enabled);
  const forecast = useExpenseForecast(enabled);
  const patterns = usePurchasePatterns(enabled);

  // One failure card per section that did not arrive; a blank would read as "nothing to
  // show".
  const failures = useMemo<StatsSectionFailure[]>(
    () =>
      [
        {
          key: "rotation",
          message: t("errors.failedToLoadRotationAnalysis"),
          error: rotation.error,
          onRetry: rotation.refetch,
        },
        {
          key: "alerts",
          message: t("errors.failedToLoadAlerts"),
          error: alerts.error,
          onRetry: alerts.refetch,
        },
        {
          key: "forecast",
          message: t("errors.failedToLoadExpenseForecast"),
          error: forecast.error,
          onRetry: forecast.refetch,
        },
        {
          key: "patterns",
          message: t("errors.failedToLoadPurchasePatterns"),
          error: patterns.error,
          onRetry: patterns.refetch,
        },
      ].filter((section) => section.error),
    [
      t,
      rotation.error,
      rotation.refetch,
      alerts.error,
      alerts.refetch,
      forecast.error,
      forecast.refetch,
      patterns.error,
      patterns.refetch,
    ],
  );

  return { rotation, alerts, forecast, patterns, failures };
}
