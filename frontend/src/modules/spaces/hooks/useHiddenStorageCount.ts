import { useQuery } from "@tanstack/react-query";
import { storagesApi } from "@/lib/api/storages";
import { queryKeys } from "@/hooks/queries/keys";

/** A hidden place the note can name, and the module that owns it. */
export interface HiddenStoragePlace {
  id: string;
  name: string;
  contextTag: string | null;
}

/**
 * How many locations the module-data policy is keeping off this list, and
 * the first places it is keeping out so the note can name them.
 *
 * The count is the server's answer to `module_owned_only`: the backend
 * decides which context tags a vertical module claims, so counting tagged
 * rows here would over-count every tag that stays on the list.
 * The probe asks for two rows — enough to name the one or two places a
 * fresh organization hides, without reading a large catalogue.
 *
 * The probe steps aside while the reader is narrowing the list themselves:
 * a stale answer must not speak over their own filtering, and a narrowed
 * list must not pay for a request it will not use.
 */
export function useHiddenStorageCount(
  excludeModuleContexts: boolean,
  isLoading: boolean,
  filtersActive: boolean,
): { count: number; places: HiddenStoragePlace[] } {
  const shouldProbe = excludeModuleContexts && !isLoading && !filtersActive;
  const hidden = useQuery({
    queryKey: [...queryKeys.storages.all, "total", "hidden"],
    queryFn: () =>
      storagesApi.getPage({
        module_owned_only: true,
        counts: false,
        limit: 2,
      }),
    enabled: shouldProbe,
  });
  // A probe that failed has no count to give; the list beside it reports its
  // own failure, so this stays quiet instead of claiming nothing is hidden.
  if (!shouldProbe || !hidden.data) return { count: 0, places: [] };
  return {
    count: hidden.data.total,
    places: hidden.data.items.map((row) => ({
      id: row.id,
      name: row.name,
      contextTag: row.context_tag ?? null,
    })),
  };
}
