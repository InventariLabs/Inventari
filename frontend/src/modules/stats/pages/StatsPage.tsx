import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { Navigate, useLocation } from "react-router-dom";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import StatsTabs from "../components/StatsTabs";
import StatsOverviewTab from "../components/StatsOverviewTab";
import StatsAnalyticsTab from "../components/StatsAnalyticsTab";
import StatsReconciliationTab from "../components/StatsReconciliationTab";
import {
  useStatsHeadline,
  useStatsConfig,
  useReconciliation,
} from "@/modules/stats/hooks/useStats";
import { useOverviewSections } from "@/modules/stats/hooks/useOverviewSections";
import { useAnalyticsSections } from "@/modules/stats/hooks/useAnalyticsSections";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";
import { useTracksExpiry } from "@/modules/shared/hooks/useTracksExpiry";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";

export default function StatsPage() {
  const { t } = useTranslation(["stats", "common"]);
  // Several routes share this page and only the first is a nav item, so the page sets
  // its own header on each.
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
  // Fails open like the backend default, so a failed config read hides nothing.
  const { data: statsConfig, isLoading: isLoadingConfig } = useStatsConfig();
  const analyticsEnabled = statsConfig?.enable_analytics ?? true;
  // Through the shared hook, which keeps the value hidden until the setting has
  // answered, so it never flashes.
  const showInventoryValue = useShowInventoryValue();
  const showAnalytics = activeTab === "analytics" && analyticsEnabled;

  // The dashboard's heading reads the same attention count; the module-data setting
  // goes with it so both screens count the same rows.
  const excludeModuleContexts = !useShowModuleData();
  const {
    data: headline,
    isLoading: isLoadingHeadline,
    isError: isHeadlineError,
    error: headlineError,
    refetch: refetchHeadline,
  } = useStatsHeadline(excludeModuleContexts);

  const overview = useOverviewSections();
  // Gated on the module toggle too, so a visit about to be redirected fires no
  // requests.
  const analytics = useAnalyticsSections(showAnalytics);

  const reconciliation = useReconciliation(activeTab === "reconciliation");

  const tracksExpiry = useTracksExpiry();

  if (
    isLoadingHeadline ||
    overview.isLoading ||
    (activeTab === "analytics" && isLoadingConfig)
  ) {
    return <LoadingSpinner />;
  }

  // The tab is hidden and the route refuses too: a deep link lands on the overview, not
  // on a blank pane.
  if (activeTab === "analytics" && !analyticsEnabled) {
    return <Navigate to="/inventory/stats" replace />;
  }

  // Without both headline answers the health card would show a false zero.
  if (isHeadlineError) {
    return (
      <div className="space-y-4 md:space-y-6">
        <StatsTabs analyticsEnabled={analyticsEnabled} />
        <QueryError error={headlineError} onRetry={refetchHeadline} />
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <StatsTabs analyticsEnabled={analyticsEnabled} />

      {activeTab === "overview" && headline && (
        <StatsOverviewTab
          t={t}
          tracksExpiry={tracksExpiry}
          showInventoryValue={showInventoryValue}
          overview={headline.overview}
          attentionCounts={headline.counts}
          storageStats={overview.storageStats || []}
          categoryStats={overview.categoryStats || []}
          expiryForecast={overview.expiryForecast || []}
          costAnalysis={overview.costAnalysis}
          failures={overview.failures}
          showDetails={showOverviewDetails}
          onToggleDetails={() => setShowOverviewDetails((prev) => !prev)}
        />
      )}

      {activeTab === "reconciliation" && (
        <StatsReconciliationTab reconciliation={reconciliation} />
      )}

      {activeTab === "analytics" && (
        <StatsAnalyticsTab
          analytics={analytics}
          headline={headline}
          showInventoryValue={showInventoryValue}
        />
      )}
    </div>
  );
}
