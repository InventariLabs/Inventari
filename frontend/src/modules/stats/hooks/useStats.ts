import { statsApi } from "@/modules/stats/api/stats";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import type {
  OverviewStats,
  StorageStats,
  CategoryStats,
  ExpiryForecast,
} from "@/types";
import type {
  ConsumptionStats,
  CostAnalysis,
  RotationAnalysis,
  SmartAlerts,
  ExpenseForecast,
  PurchasePatterns,
  Reconciliation,
} from "@/modules/stats/types/analytics";
import { statsConfigApi, type StatsConfig } from "@/lib/api/statsConfig";
import { queryKeys } from "@/hooks/queries/keys";
import { useAttentionCounts } from "@/modules/shared/hooks/useAttentionCounts";

/**
 * Module toggles. `enable_analytics` decides whether the analytics tab and route exist
 * (off by default for food_home).
 */
export function useStatsConfig() {
  return useModuleQuery<StatsConfig>("stats", {
    queryKey: queryKeys.stats.config,
    queryFn: () => statsConfigApi.get(),
  });
}

/**
 * Like every statistics key, under the `['stats']` prefix that a stock write
 * invalidates (see invalidation.ts).
 */
export function useStatsOverview() {
  return useModuleQuery<OverviewStats>("stats", {
    queryKey: queryKeys.stats.overview,
    queryFn: () => statsApi.getOverview(),
  });
}

/**
 * The overview and the attention count as one unit: one spinner until both are in, one
 * failure card, one retry for both. Until then `data` is undefined, so a missing half
 * never reads as zero.
 */
export function useStatsHeadline(excludeModuleContexts: boolean) {
  const overview = useStatsOverview();
  const attention = useAttentionCounts(excludeModuleContexts);

  return {
    data:
      overview.data && attention.data
        ? { overview: overview.data, counts: attention.data }
        : undefined,
    isLoading: overview.isLoading || attention.isLoading,
    isError: overview.isError || attention.isError,
    error: overview.error ?? attention.error,
    refetch: () => {
      void overview.refetch();
      void attention.refetch();
    },
  };
}

export function useStatsByStorage() {
  return useModuleQuery<StorageStats[]>("stats", {
    queryKey: queryKeys.stats.byStorage,
    queryFn: () => statsApi.getByStorage(),
  });
}

export function useStatsByCategory() {
  return useModuleQuery<CategoryStats[]>("stats", {
    queryKey: queryKeys.stats.byCategory,
    queryFn: () => statsApi.getByCategory(),
  });
}

export function useExpiryForecast() {
  return useModuleQuery<ExpiryForecast[]>("stats", {
    queryKey: queryKeys.stats.expiryForecast,
    queryFn: () => statsApi.getExpiryForecast(),
  });
}

/** Usage and disposals over the last `days` days. */
export function useConsumption(days: number) {
  return useModuleQuery<ConsumptionStats>("stats", {
    queryKey: queryKeys.stats.consumption(days),
    queryFn: () => statsApi.getConsumption(days),
  });
}

export function useCostAnalysis(period: string = "month") {
  return useModuleQuery<CostAnalysis>("stats", {
    // The period is part of the key, so components asking for different periods do not
    // share a cache entry.
    queryKey: queryKeys.stats.costAnalysis(period),
    queryFn: () => statsApi.getCostAnalysis(period),
  });
}

export function useRotationAnalysis(enabled = true) {
  return useModuleQuery<RotationAnalysis>("stats", {
    queryKey: queryKeys.stats.rotationAnalysis,
    queryFn: () => statsApi.getRotationAnalysis(),
    extraEnabled: enabled,
  });
}

export function useSmartAlerts(enabled = true) {
  return useModuleQuery<SmartAlerts>("stats", {
    queryKey: queryKeys.stats.smartAlerts,
    queryFn: () => statsApi.getSmartAlerts(),
    extraEnabled: enabled,
  });
}

export function useExpenseForecast(
  enabled = true,
  period: "week" | "month" | "quarter" = "month",
) {
  return useModuleQuery<ExpenseForecast>("stats", {
    queryKey: queryKeys.stats.expenseForecast(period),
    queryFn: () => statsApi.getExpenseForecast(period),
    extraEnabled: enabled,
  });
}

export function usePurchasePatterns(enabled = true) {
  return useModuleQuery<PurchasePatterns>("stats", {
    queryKey: queryKeys.stats.purchasePatterns,
    queryFn: () => statsApi.getPurchasePatterns(),
    extraEnabled: enabled,
  });
}

/**
 * The pair comparisons behind the drift warning admins receive. The default cache
 * time, not a longer one: a stale answer to whether two records agree is worthless.
 */
export function useReconciliation(enabled = true) {
  return useModuleQuery<Reconciliation>("stats", {
    queryKey: queryKeys.stats.reconciliation,
    queryFn: () => statsApi.getReconciliation(),
    extraEnabled: enabled,
  });
}
