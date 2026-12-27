import { useQuery } from "@tanstack/react-query";
import { storagesApi } from "@/lib/api/storages";
import { queryKeys } from "@/hooks/queries/keys";
import { isIdentifierRejection } from "@/lib/errors";
import { useLocationsById } from "@/module-sdk";
import type {
  StorageLocationBreadcrumb,
  StorageLocationSummary,
} from "@/types";

/**
 * The location named by the address: its list row (counts and inherited fields
 * included), its path, and, when the lists keep it off, why.
 *
 * Read by id, since the lists load level by level. A miss in the scoped read can mean
 * an unknown id or a module-owned, virtual or archived location, so only then a second,
 * unscoped read runs.
 */
export function useSelectedStorage(
  selectedId: string | undefined,
  excludeModuleContexts: boolean,
) {
  const id = selectedId ?? "";
  const scoped = useQuery({
    queryKey: [
      ...queryKeys.storages.all,
      "selected",
      id,
      { exclude: excludeModuleContexts },
    ],
    queryFn: async (): Promise<StorageLocationSummary | null> => {
      const page = await storagesApi.getPage({
        ids: [id],
        exclude_module_contexts: excludeModuleContexts || undefined,
        limit: 1,
      });
      return page.items[0] ?? null;
    },
    enabled: !!selectedId,
  });
  const malformed = isIdentifierRejection(scoped.error);
  const missed = scoped.data === null;
  const named = useLocationsById(missed ? [id] : []);
  const breadcrumb = useQuery<StorageLocationBreadcrumb[]>({
    // Under the namespace root, so a rename or a move refreshes the path.
    queryKey: [...queryKeys.storages.all, "breadcrumb", id],
    queryFn: () => storagesApi.getBreadcrumb(id),
    enabled: !!selectedId && scoped.data != null,
  });

  const lookupPending = missed && named.isLoading;
  return {
    /** The row, when the lists show this place. */
    summary: scoped.data ?? undefined,
    /** The place the lists keep off, to say why. */
    withheld: missed ? named.byId.get(id) : undefined,
    /** Root first, the place itself last. */
    path: breadcrumb.data ?? [],
    isLoading: !!selectedId && (scoped.isLoading || lookupPending),
    /** An earlier read brought the place and its path, whatever failed since. */
    drawable: scoped.data != null && breadcrumb.data !== undefined,
    // The pane draws the path: without it the place would seem to stand at the top.
    isError:
      (scoped.isError && !malformed) ||
      breadcrumb.isError ||
      (missed && named.isError),
    error: scoped.error ?? breadcrumb.error ?? named.error,
    refetch: () => {
      void scoped.refetch();
      void breadcrumb.refetch();
      if (missed) void named.refetch();
    },
  };
}
