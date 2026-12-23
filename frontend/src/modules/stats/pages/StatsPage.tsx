import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { Navigate, useLocation } from "react-router-dom";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { Card } from "@/components/ui/Card";
import StatsTabs from "../components/StatsTabs";
import RotationAnalysisCard from "../components/RotationAnalysisCard";
import SmartAlertsPanel from "../components/SmartAlertsPanel";
import ExpenseForecastChart from "../components/ExpenseForecastChart";
import PurchasePatternsGrid from "../components/PurchasePatternsGrid";
import StatsOverviewTab from "../components/StatsOverviewTab";
import StockReconciliationPanel from "../components/StockReconciliationPanel";
import type { StatsSectionFailure } from "../components/StatsOverviewTab";
import {
  useStatsHeadline,
  useStatsByStorage,
  useStatsByCategory,
  useExpiryForecast,
  useCostAnalysis,
  useRotationAnalysis,
  useSmartAlerts,
  useExpenseForecast,
  usePurchasePatterns,
  useStatsConfig,
  useReconciliation,
} from "@/modules/stats/hooks/useStats";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";
import { useTracksExpiry } from "@/modules/shared/hooks/useTracksExpiry";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";

function StatsSpinner() {
  return (
    <div className="flex justify-center items-center py-16">
      <LoadingSpinner />
    </div>
  );
}

export default function StatsPage() {
  const { t } = useTranslation(["stats", "common"]);
  // Several routes, one page. Only the first is a nav item, and the header is no
  // longer lent to nested routes, so the page says what it is on both.
  const { setHeader } = useModulePageHeader();
  useEffect(() => {
    setHeader({ title: t("stats:title"), subtitle: t("stats:subtitle") });
  }, [setHeader, t]);
  const location = useLocation();
  const activeTab = useMemo<"overview" | "analytics" | "reconciliation">(() => {
    if (location.pathname.startsWith("/inventory/stats/analytics"))
      return "analytics";
    if (location.pathname.startsWith("/inventory/stats/reconciliation"))
      return "reconciliation";
    return "overview";
  }, [location.pathname]);
  const [showOverviewDetails, setShowOverviewDetails] = useState(false);
  // The analytics tab exists only where the organization has the
  // history to feed it — the profile presets the toggle (off for food_home),
  // an admin can flip it in module settings. Fail-open matches the backend
  // default, so a failed config fetch changes nothing for existing users.
  const { data: statsConfig, isLoading: isLoadingConfig } = useStatsConfig();
  const analyticsEnabled = statsConfig?.enable_analytics ?? true;
  // Same gate, other surface: the value signal on the overview is a business
  // metric, and the home profile presets it off. Read through the one hook
  // every other screen uses, so the figure stays hidden until the setting
  // has answered instead of showing for a moment and being taken back.
  const showInventoryValue = useShowInventoryValue();
  const showAnalytics = activeTab === "analytics" && analyticsEnabled;

  // The overview and the attention count the dashboard's heading reads too —
  // one endpoint, one number, whichever screen asks. They arrive as one unit:
  // one spinner until both are in, one failure card when either is not, and
  // one retry that asks both again (see `useStatsHeadline`). The module-data
  // setting travels with the count so both screens narrow to the same rows.
  const excludeModuleContexts = !useShowModuleData();
  const {
    data: headline,
    isLoading: isLoadingHeadline,
    isError: isHeadlineError,
    error: headlineError,
    refetch: refetchHeadline,
  } = useStatsHeadline(excludeModuleContexts);

  // The overview's four supporting queries. Each one reports its own
  // failure: a tab renders only when *every* one of them has arrived, so one
  // 500 does not blank the page (see StatsSectionFailure).
  const {
    data: storageStats,
    isLoading: isLoadingStorage,
    error: storageError,
    refetch: refetchStorage,
  } = useStatsByStorage();
  const {
    data: categoryStats,
    isLoading: isLoadingCategory,
    error: categoryError,
    refetch: refetchCategory,
  } = useStatsByCategory();
  const {
    data: expiryForecast,
    isLoading: isLoadingForecast,
    error: expiryError,
    refetch: refetchExpiry,
  } = useExpiryForecast();
  const {
    data: costAnalysis,
    isLoading: isLoadingCost,
    error: costError,
    refetch: refetchCost,
  } = useCostAnalysis();

  // Analytics queries — gated on the module toggle too, so a visit that is
  // about to be redirected away does not fire four requests on the way out.
  const {
    data: rotationAnalysis,
    isLoading: isLoadingRotation,
    error: rotationError,
    refetch: refetchRotation,
  } = useRotationAnalysis(showAnalytics);

  const {
    data: smartAlerts,
    isLoading: isLoadingAlerts,
    error: alertsError,
    refetch: refetchAlerts,
  } = useSmartAlerts(showAnalytics);

  const {
    data: expenseForecast,
    isLoading: isLoadingForecastAdvanced,
    error: forecastError,
    refetch: refetchExpenseForecast,
  } = useExpenseForecast(showAnalytics);

  const {
    data: purchasePatterns,
    isLoading: isLoadingPatterns,
    error: patternsError,
    refetch: refetchPatterns,
  } = usePurchasePatterns(showAnalytics);

  const {
    data: reconciliation,
    dataUpdatedAt: reconciliationCheckedAt,
    isLoading: isLoadingReconciliation,
    error: reconciliationError,
    refetch: refetchReconciliation,
  } = useReconciliation(activeTab === "reconciliation");

  const tracksExpiry = useTracksExpiry();

  const overviewFailures = useMemo<StatsSectionFailure[]>(
    () =>
      (
        [
          {
            key: "storage",
            message: t("errors.failedToLoadStorageDistribution"),
            error: storageError,
            onRetry: refetchStorage,
          },
          {
            key: "category",
            message: t("errors.failedToLoadCategoryDistribution"),
            error: categoryError,
            onRetry: refetchCategory,
          },
          {
            key: "expiry",
            message: t("errors.failedToLoadExpiryForecast"),
            error: expiryError,
            onRetry: refetchExpiry,
          },
          {
            key: "cost",
            message: t("errors.failedToLoadCostAnalysis"),
            error: costError,
            onRetry: refetchCost,
          },
        ] as const
      )
        .filter((section) => section.error)
        .map((section) => ({ ...section, onRetry: () => section.onRetry() })),
    [
      t,
      storageError,
      refetchStorage,
      categoryError,
      refetchCategory,
      expiryError,
      refetchExpiry,
      costError,
      refetchCost,
    ],
  );

  // One failure card per analytics section that did not arrive, the same
  // shape the overview tab renders. A section without its own card stood
  // blank, which read as "nothing to show" rather than "we could not ask".
  const analyticsFailures = useMemo<StatsSectionFailure[]>(
    () =>
      [
        {
          key: "rotation",
          message: t("errors.failedToLoadRotationAnalysis"),
          error: rotationError,
          onRetry: refetchRotation,
        },
        {
          key: "alerts",
          message: t("errors.failedToLoadAlerts"),
          error: alertsError,
          onRetry: refetchAlerts,
        },
        {
          key: "forecast",
          message: t("errors.failedToLoadExpenseForecast"),
          error: forecastError,
          onRetry: refetchExpenseForecast,
        },
        {
          key: "patterns",
          message: t("errors.failedToLoadPurchasePatterns"),
          error: patternsError,
          onRetry: refetchPatterns,
        },
      ].filter((section) => section.error),
    [
      t,
      rotationError,
      refetchRotation,
      alertsError,
      refetchAlerts,
      forecastError,
      refetchExpenseForecast,
      patternsError,
      refetchPatterns,
    ],
  );

  if (
    isLoadingHeadline ||
    isLoadingStorage ||
    isLoadingCategory ||
    isLoadingForecast ||
    isLoadingCost ||
    (activeTab === "analytics" && isLoadingConfig)
  ) {
    return <LoadingSpinner />;
  }

  // Route gate: the tab is hidden, and the route itself refuses — a deep
  // link lands back on the overview, not on a blank analytics pane.
  if (activeTab === "analytics" && !analyticsEnabled) {
    return <Navigate to="/inventory/stats" replace />;
  }

  // The headline numbers; a failed half leaves the health card unable to say
  // anything true, so neither is allowed to render a zero over it.
  if (isHeadlineError) {
    return (
      <div className="space-y-6">
        <StatsTabs analyticsEnabled={analyticsEnabled} />
        <QueryError error={headlineError} onRetry={refetchHeadline} />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <StatsTabs analyticsEnabled={analyticsEnabled} />

      {activeTab === "overview" && headline && (
        <StatsOverviewTab
          t={t}
          tracksExpiry={tracksExpiry}
          showInventoryValue={showInventoryValue}
          overview={headline.overview}
          attentionCounts={headline.counts}
          storageStats={storageStats || []}
          categoryStats={categoryStats || []}
          expiryForecast={expiryForecast || []}
          costAnalysis={costAnalysis}
          failures={overviewFailures}
          showDetails={showOverviewDetails}
          onToggleDetails={() => setShowOverviewDetails((prev) => !prev)}
        />
      )}

      {activeTab === "reconciliation" && (
        <div className="animate-in fade-in duration-500">
          {isLoadingReconciliation && <StatsSpinner />}
          {reconciliationError && (
            <QueryError
              error={reconciliationError}
              message={t("errors.failedToLoadReconciliation")}
              onRetry={() => refetchReconciliation()}
            />
          )}
          {reconciliation && (
            <StockReconciliationPanel
              data={reconciliation}
              checkedAt={reconciliationCheckedAt}
            />
          )}
        </div>
      )}

      {activeTab === "analytics" && (
        <div className="space-y-8 animate-in fade-in duration-500">
          {(isLoadingRotation ||
            isLoadingAlerts ||
            isLoadingForecastAdvanced ||
            isLoadingPatterns) && <StatsSpinner />}

          {/* What failed, and the one action that can change it. Each block
              names the failure and gives the reader something to press. */}
          {analyticsFailures.map((failure) => (
            <QueryError
              key={failure.key}
              error={failure.error}
              message={failure.message}
              onRetry={failure.onRetry}
            />
          ))}

          {smartAlerts &&
          smartAlerts.alerts &&
          smartAlerts.alerts.length > 0 ? (
            <SmartAlertsPanel alerts={smartAlerts} t={t} />
          ) : !isLoadingAlerts && !alertsError ? (
            <Card className="p-8 text-center border-border">
              <p className="text-on-secondary font-medium">
                {headline && headline.overview.total_items > 0
                  ? t("analytics.alerts.noAlerts")
                  : t("analytics.alerts.noData")}
              </p>
            </Card>
          ) : null}

          {rotationAnalysis ? (
            <RotationAnalysisCard
              data={rotationAnalysis}
              t={t}
              showInventoryValue={showInventoryValue}
            />
          ) : !isLoadingRotation && !rotationError ? (
            <Card className="p-8 text-center border-border">
              <p className="text-on-secondary font-medium">
                {t("analytics.rotation.noData")}
              </p>
            </Card>
          ) : null}

          {expenseForecast ? (
            <ExpenseForecastChart
              data={expenseForecast}
              t={t}
              showInventoryValue={showInventoryValue}
            />
          ) : !isLoadingForecastAdvanced && !forecastError ? (
            <Card className="p-8 text-center border-border">
              <p className="text-on-secondary font-medium">
                {t("analytics.forecast.noData")}
              </p>
            </Card>
          ) : null}

          {purchasePatterns ? (
            <PurchasePatternsGrid
              data={purchasePatterns}
              t={t}
              showInventoryValue={showInventoryValue}
            />
          ) : !isLoadingPatterns && !patternsError ? (
            <Card className="p-8 text-center border-border">
              <p className="text-on-secondary font-medium">
                {t("analytics.patterns.noPatterns")}
              </p>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
