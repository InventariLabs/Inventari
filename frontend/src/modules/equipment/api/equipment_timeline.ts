import type { components } from "@/types/api-generated";
import { api } from "@/lib/api/client";

/**
 * One server-assembled timeline entry (GET /equipment/assets/{id}/timeline).
 * One shape carries every kind; which fields are filled depends on `kind`.
 */
export type AssetTimelineEvent = components["schemas"]["AssetTimelineEvent"];

export const assetTimelineApi = {
  getAssetTimeline: async (itemId: string): Promise<AssetTimelineEvent[]> => {
    const response = await api.get<{ events: AssetTimelineEvent[] }>(
      `/equipment/assets/${itemId}/timeline`,
    );
    return response.data.events;
  },
};
