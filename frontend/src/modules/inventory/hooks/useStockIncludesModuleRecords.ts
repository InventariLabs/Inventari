import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { storagesApi } from "@/lib/api/storages";
import { useItems } from "./useItems";

/** Enough of the places modules own to find one that holds something. */
const PLACES_PROBED = 100;

/**
 * Whether the organization keeps stock the product and location lists leave out: a
 * module's record, or any record in a module's place (an empty one alone proves
 * nothing). It is about the organization, not the rows on screen. A failed probe, or
 * counts both at the server's cap, count as none.
 */
export function useStockIncludesModuleRecords(enabled: boolean): boolean {
  const everything = useItems({ limit: 1 }, false, { enabled });
  const general = useItems({ exclude_module_contexts: true, limit: 1 }, false, {
    enabled,
  });
  const places = useQuery({
    queryKey: [...queryKeys.storages.all, "module-owned", "with-counts"],
    queryFn: () =>
      storagesApi.getPage({ module_owned_only: true, limit: PLACES_PROBED }),
    enabled,
  });
  if (!enabled) return false;
  const ownRecords =
    everything.data !== undefined &&
    general.data !== undefined &&
    everything.data.total > general.data.total;
  const ownPlaces =
    places.data !== undefined &&
    places.data.items.some((place) => (place.total_items_count ?? 0) > 0);
  return ownRecords || ownPlaces;
}
