import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { StatsSectionFailure } from "../components/StatsOverviewTab";
import {
  useStatsByStorage,
  useStatsByCategory,
  useExpiryForecast,
  useCostAnalysis,
} from "./useStats";

/**
 * The overview tab's sections. Each query reports its own failure, so one 500
 * does not blank the page (see StatsSectionFailure).
 */
export function useOverviewSections() {
  const { t } = useTranslation(["stats", "common"]);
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

  const failures = useMemo<StatsSectionFailure[]>(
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

  return {
    storageStats,
    categoryStats,
    expiryForecast,
    costAnalysis,
    isLoading:
      isLoadingStorage ||
      isLoadingCategory ||
      isLoadingForecast ||
      isLoadingCost,
    failures,
  };
}
