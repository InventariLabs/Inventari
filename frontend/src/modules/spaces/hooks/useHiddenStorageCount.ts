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
 * How many locations the module-data policy keeps off this list, and the first ones so
 * the note can name them (two rows: enough for what a fresh organization hides).
 *
 * Counted by the server (`module_owned_only`), which decides which context tags a
 * module claims; counting tagged rows here would over-count tags that stay on the list.
 * Off while the reader filters: a stale count must not speak over their filter.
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
  // A failed probe stays quiet: the list beside it reports its own failure.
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
