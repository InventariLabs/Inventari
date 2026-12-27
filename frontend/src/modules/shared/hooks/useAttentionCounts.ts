import { useQuery } from "@tanstack/react-query";
import { itemsApi } from "@/lib/api/items";
import type { AttentionCounts } from "@/types";
import { queryKeys } from "@/hooks/queries/keys";

/** The query behind {@link useAttentionCounts}: key and fetch, shared. */
export function attentionCountsQuery(excludeModuleContexts: boolean) {
  return {
    queryKey: [
      ...queryKeys.items.all,
      "attention-counts",
      excludeModuleContexts,
    ] as const,
    queryFn: () =>
      itemsApi.getAttentionCounts({
        exclude_module_contexts: excludeModuleContexts,
      }),
  };
}

/**
 * What needs attention: expired and expiring-soon records plus short products,
 * uncapped. Low stock is counted per product, the rule the purchasing engine
 * reads.
 *
 * The inventory dashboard's heading, the statistics health card and the
 * launcher tile's badge (through `attentionCountsQuery`) share this key, so one
 * request gives them one number.
 *
 * `excludeModuleContexts` is the organization's "show module data" setting,
 * passed as the item list passes it, so the heading never counts a record the
 * list would hide.
 */
export function useAttentionCounts(excludeModuleContexts: boolean) {
  return useQuery<AttentionCounts>(attentionCountsQuery(excludeModuleContexts));
}

/**
 * The heading's number: the rows the "needs attention" list opens with. The
 * shares do not sum to it, because `low_stock` counts products and the list
 * shows their records.
 */
export function attentionCount(counts: AttentionCounts | undefined): number {
  return counts?.records ?? 0;
}
