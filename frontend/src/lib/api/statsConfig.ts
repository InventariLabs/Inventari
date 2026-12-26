import { api } from "@/lib/api/client";
import type { components } from "@/types/api-generated";

export type StatsConfig = components["schemas"]["StatsConfig"];

/**
 * The organization's stats-module config. `show_inventory_value` is read by
 * screens outside the stats module (the product list's footer, a product's
 * record), so it is served at the stats:read level, while the generic
 * module-settings endpoint is for administrators only.
 */
export const statsConfigApi = {
  get: async (): Promise<StatsConfig> => {
    const response = await api.get<StatsConfig>("/stats/config");
    return response.data;
  },
};
