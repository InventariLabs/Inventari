import type {
  AttentionCounts,
  OverviewStats,
  StorageStats,
  CategoryStats,
  ExpiryForecast,
} from "@/types";
import type { CostAnalysis } from "@/modules/stats/types/analytics";
import { TranslateFn } from "@/types/i18n";
import { attentionCount } from "@/modules/shared/hooks/useAttentionCounts";
import { StatsHealthCard } from "./StatsHealthCard";
import { StatsOverviewCards } from "./StatsOverviewCards";
import { StatsDistributionGrid } from "./StatsDistributionGrid";
import { StatsExpiryForecast } from "./StatsExpiryForecast";
import { StatsCostAnalysis } from "./StatsCostAnalysis";
import { QueryFailure } from "@/components/ui/QueryResult";

/**
 * A section whose numbers did not arrive. Each section waits on its own query, so a
 * failed one says so and offers a retry while the rest of the tab renders.
 */
export type StatsSectionFailure = {
  key: string;
  message: string;
  error: unknown;
  onRetry: () => void;
};

type Props = {
  t: TranslateFn;
  overview: OverviewStats;
  /** The three attention shares, from the one endpoint both screens read. */
  attentionCounts: AttentionCounts;
  storageStats: StorageStats[];
  categoryStats: CategoryStats[];
  expiryForecast: ExpiryForecast[];
  costAnalysis: CostAnalysis | undefined;
  failures: StatsSectionFailure[];
  showDetails: boolean;
  onToggleDetails: () => void;
  tracksExpiry: boolean;
  /** Whether the total value shows (a module setting, off by default for a home). */
  showInventoryValue: boolean;
};

export default function StatsOverviewTab({
  t,
  overview,
  attentionCounts,
  storageStats,
  categoryStats,
  expiryForecast,
  costAnalysis,
  failures,
  showDetails,
  onToggleDetails,
  tracksExpiry,
  showInventoryValue,
}: Props) {
  // From the overview, which sums over the items: category subtotals miss products
  // without a category, e.g. right after an import. Nobody having priced anything is
  // unknown, not zero.
  const totalInventoryValue =
    overview?.value_known === false ? null : Number(overview?.total_value) || 0;
  // The dashboard's attention card reads the same count (`useAttentionCounts`):
  // expired, expiring soon or running low by the product-level rule. Computed from the
  // overview it would differ.
  const needsAttentionCount = attentionCount(attentionCounts);

  return (
    <div className="space-y-6 md:space-y-10">
      <StatsHealthCard
        t={t}
        showInventoryValue={showInventoryValue}
        needsAttentionCount={needsAttentionCount}
        lowStockCount={attentionCounts.low_stock}
        totalInventoryValue={totalInventoryValue}
        workInProgressValue={overview?.work_in_progress_value ?? 0}
        excludedOtherCurrencyCount={
          overview?.excluded_other_currency_count ?? 0
        }
        unvaluedStockCount={overview?.unvalued_stock_count ?? 0}
        unpricedItemCount={overview?.unpriced_item_count ?? 0}
        valueScope={
          overview?.value_scope === "organization"
            ? "organization"
            : "locations"
        }
        showDetails={showDetails}
        onToggleDetails={onToggleDetails}
      />

      {showDetails && (
        <>
          {failures.map((failure) => (
            <QueryFailure
              key={failure.key}
              error={failure.error}
              message={failure.message}
              onRetry={failure.onRetry}
            />
          ))}

          <StatsOverviewCards
            t={t}
            overview={overview}
            attentionCounts={attentionCounts}
            tracksExpiry={tracksExpiry}
          />

          <StatsDistributionGrid
            t={t}
            storageStats={storageStats}
            categoryStats={categoryStats}
            showInventoryValue={showInventoryValue}
          />

          <StatsExpiryForecast t={t} expiryForecast={expiryForecast} />

          {costAnalysis && (
            <StatsCostAnalysis
              t={t}
              costAnalysis={costAnalysis}
              valueUnknown={totalInventoryValue === null}
              showInventoryValue={showInventoryValue}
            />
          )}
        </>
      )}
    </div>
  );
}
