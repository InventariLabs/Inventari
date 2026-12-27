import { api } from "@/lib/api/client";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { useStorageTypesTrackExpiry } from "./useStorages";

/**
 * Whether this organization tracks expiry: a location that behaves that way, or
 * a record that carries a date. The health card, the detail cards, the alerts
 * and the products list all ask here.
 *
 * The second signal is the statistics overview, under the key the stats
 * module's own overview uses, so both share one answer. With the stats module
 * off it is not asked, and the locations decide alone.
 */
export function useTracksExpiry(): boolean {
  const byStorageType = useStorageTypesTrackExpiry();
  const { data: overview } = useModuleQuery("stats", {
    queryKey: queryKeys.stats.overview,
    queryFn: async () =>
      (await api.get<{ tracks_expiry?: boolean }>("/stats/overview")).data,
  });
  return byStorageType || Boolean(overview?.tracks_expiry);
}
