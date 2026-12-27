import {
  attentionCount,
  attentionCountsQuery,
} from "@/modules/shared/hooks/useAttentionCounts";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { useLauncherStatusBadge } from "@/modules/shared/hooks/useLauncherStatusBadge";

/**
 * The launcher tile's badge: what the overview heading shows, narrowed by "show module
 * data" as it is, so tile and card agree. Null while loading or at zero; `failed` on
 * error.
 */
export function useInventoryStatusBadge() {
  const excludeModuleContexts = !useShowModuleData();
  return useLauncherStatusBadge({
    // The dashboard heading and statistics health card share this key: one request.
    ...attentionCountsQuery(excludeModuleContexts),
    labelKey: "inventory:statusBadge.needsAttention",
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    extractCount: attentionCount,
  });
}
