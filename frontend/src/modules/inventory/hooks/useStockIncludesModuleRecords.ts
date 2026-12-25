import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { storagesApi } from "@/lib/api/storages";
import { useItems } from "./useItems";

/** Enough of the places modules own to find one that holds something. */
const PLACES_PROBED = 100;

/**
 * Whether the organization keeps stock that the product and location lists
 * leave out: a record that belongs to a module, or any record standing in a
 * module's own place.
 *
 * A place alone proves nothing: a module may bring one with it when it is
 * switched on, and until something stands there no stock row names it.
 *
 * The answer is about the organization, not about the rows on screen, so it
 * holds while the reader narrows them. A probe that failed, or product counts
 * that both stopped at the server's cap, tell no difference and count as none.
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
