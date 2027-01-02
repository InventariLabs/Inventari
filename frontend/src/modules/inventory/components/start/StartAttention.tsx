import { useTranslation } from "react-i18next";
import { allForbidden } from "@/lib/errors";
import { AttentionCard } from "@/module-sdk";
import { useItemAggregates } from "@/modules/inventory/hooks/useItems";
import { useAttentionCounts } from "@/modules/shared/hooks/useAttentionCounts";

/** What needs attention, in two lines; each count opens the list narrowed to it. */
export function StartAttention({
  excludeModuleContexts,
}: {
  excludeModuleContexts: boolean;
}) {
  const { t } = useTranslation(["common", "items"]);
  const {
    data: counts,
    error,
    isLoading,
    refetch,
  } = useAttentionCounts(excludeModuleContexts);
  // "All under control" is about products; only with nothing to report is it worth
  // asking whether there are any.
  const nothing =
    counts !== undefined &&
    counts.expired + counts.expiring_soon + counts.low_stock === 0;
  const totals = useItemAggregates(
    { exclude_module_contexts: excludeModuleContexts },
    { enabled: nothing },
  );
  const noProducts = totals.data?.product_count === 0;

  return (
    <AttentionCard
      variant="compact"
      heading={t("common:dashboard.attention.partial")}
      linkLabel={t("common:dashboard.allCount", {
        number: counts?.records ?? 0,
      })}
      linkHref="/inventory/items?filter=needs-attention"
      chips={[
        {
          key: "expired",
          count: counts?.expired,
          href: "/inventory/items?filter=expired",
        },
        {
          key: "expiring",
          count: counts?.expiring_soon,
          href: "/inventory/items?filter=expiring",
        },
        {
          key: "low",
          count: counts?.low_stock,
          href: "/inventory/items?filter=low-stock",
        },
      ]}
      quiet={{
        okText: noProducts
          ? t("items:empty.title")
          : t("common:dashboard.attention.quiet"),
        neutral: noProducts,
      }}
      loading={isLoading || totals.isLoading}
      unavailable={
        error
          ? {
              message: t("common:dashboard.attention.unavailable"),
              retryLabel: t("common:actions.retry"),
              onRetry: () => void refetch(),
              forbidden: allForbidden([error]),
              partialLabel: t("common:dashboard.attention.partial"),
            }
          : undefined
      }
    />
  );
}
