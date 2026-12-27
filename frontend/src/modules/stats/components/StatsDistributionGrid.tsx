import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { CategoryAvatar } from "@/components/ui/CategoryAvatar";
import type { StorageStats, CategoryStats } from "@/types";
import { TranslateFn } from "@/types/i18n";
import { categoryLabel } from "@/lib/i18nHelpers";
import { useMoney } from "@/hooks/useMoney";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";

/**
 * A location's or a category's name, as its owner typed it. Between capitals,
 * which have no ascenders to carry the eye across a gap, a word space reads
 * narrower than in running text, so the name takes a wider one: "RACK A-01"
 * stays two words.
 */
const NAME_TEXT =
  "text-sm font-semibold text-on-secondary [word-spacing:0.15em]";

/**
 * A bar's share of the longest one. Nothing to measure against draws nothing:
 * 0 / 0 is no width a browser accepts, and the bar then fills its track.
 */
function barWidth(value: number, max: number): string {
  return `${max > 0 ? (value / max) * 100 : 0}%`;
}

type Props = {
  t: TranslateFn;
  storageStats: StorageStats[];
  categoryStats: CategoryStats[];
  /**
   * Whether this profile shows stock value at all — the home profile presets
   * it off, and every money figure on the grid goes with it.
   */
  showInventoryValue?: boolean;
};

export function StatsDistributionGrid({
  t,
  storageStats,
  categoryStats,
  showInventoryValue = true,
}: Props) {
  const money = useMoney();
  const maxStorageCount = Math.max(
    0,
    ...(storageStats ?? []).map((stat) => stat.items_count),
  );
  // A category's bar follows the figure printed large beside it: the value
  // while money is on and there is any, the count otherwise.
  const barsByValue =
    showInventoryValue &&
    (categoryStats ?? []).some((stat) => stat.total_value > 0);
  const categoryBar = (stat: CategoryStats) =>
    barsByValue ? stat.total_value : stat.items_count;
  const maxCategory = Math.max(0, ...(categoryStats ?? []).map(categoryBar));
  // A place by its path: two shelves of one name in different rooms are two
  // bars, and the bare name made them read as one place.
  const placeName = useStorageLocationLabels(
    storageStats.map((stat) => stat.location_id),
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-8">
      <Card className="p-4 sm:p-8 border border-transparent">
        <h2 className="text-sm font-semibold text-on-muted uppercase tracking-wide mb-4 sm:mb-8 ml-1">
          {t("stats:storageDistribution")}
        </h2>
        {storageStats && storageStats.length > 0 ? (
          <div className="space-y-4 md:space-y-6">
            {/* Fullest first, so the places that matter lead and the empty
                ones close the list. */}
            {[...storageStats]
              .sort((a, b) => b.items_count - a.items_count)
              .map((stat, idx) => (
                <div
                  key={
                    stat.location_id ||
                    `${stat.location_name || "storage"}-${idx}`
                  }
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className={NAME_TEXT}>
                      {placeName(stat.location_id, stat.location_name)}
                    </span>
                    <Badge variant="secondary">
                      {t("stats:recordCount", { count: stat.items_count })}
                    </Badge>
                  </div>
                  <div className="w-full bg-surface-raised rounded-full h-2.5 overflow-hidden">
                    <div
                      className="bg-accent-500 h-full rounded-full transition-all duration-1000"
                      style={{
                        width: barWidth(stat.items_count, maxStorageCount),
                      }}
                    />
                  </div>
                </div>
              ))}
          </div>
        ) : (
          <p className="text-on-muted text-center py-8 font-medium italic">
            {t("stats:noData")}
          </p>
        )}
      </Card>

      <Card className="p-4 sm:p-8 border border-transparent">
        <h2 className="text-sm font-semibold text-on-muted uppercase tracking-wide mb-4 sm:mb-8 ml-1">
          {t("stats:categoryDistribution")}
        </h2>
        {showInventoryValue && (
          <p className="text-xs text-on-secondary -mt-2 sm:-mt-6 mb-4 sm:mb-6 ml-1">
            {t("stats:categoryValueHint")}
          </p>
        )}
        {categoryStats && categoryStats.length > 0 ? (
          <div className="space-y-4 md:space-y-6">
            {[...categoryStats]
              // Ordering follows the figure the reader can see: the value
              // while money is on, the count the bars are drawn from once
              // it is off — a hidden amount explains nothing on screen.
              .sort((a, b) =>
                showInventoryValue
                  ? b.total_value - a.total_value
                  : b.items_count - a.items_count,
              )
              .map((stat, idx) => (
                <div
                  key={
                    stat.category_id ||
                    `${stat.category_name || "category"}-${idx}`
                  }
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-3">
                      <CategoryAvatar
                        category={{
                          name: categoryLabel(
                            t,
                            stat.category_code,
                            stat.category_name,
                          ),
                          code: stat.category_code ?? null,
                        }}
                        size="sm"
                      />
                      <span className={NAME_TEXT}>
                        {categoryLabel(
                          t,
                          stat.category_code,
                          stat.category_name,
                        )}
                      </span>
                    </div>
                    <div className="flex flex-col items-end">
                      {showInventoryValue && (
                        <span className="text-sm font-semibold text-on">
                          {/* Records nobody priced add up to nothing,
                              which is not a value of zero. */}
                          {!stat.total_value && (stat.unpriced_count ?? 0) > 0
                            ? "—"
                            : money(stat.total_value ?? 0)}
                        </span>
                      )}
                      <span className="text-[10px] text-on-muted font-medium uppercase">
                        {t("stats:recordCount", { count: stat.items_count })}
                      </span>
                    </div>
                  </div>
                  <div className="w-full bg-surface-raised rounded-full h-2.5 overflow-hidden">
                    <div
                      className="bg-primary-500 h-full rounded-full transition-all duration-1000"
                      style={{
                        width: barWidth(categoryBar(stat), maxCategory),
                      }}
                    />
                  </div>
                </div>
              ))}
          </div>
        ) : (
          <p className="text-on-muted text-center py-8 font-medium italic">
            {t("stats:noData")}
          </p>
        )}
      </Card>
    </div>
  );
}
