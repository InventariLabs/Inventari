import { useQuery } from "@tanstack/react-query";
import { storagesApi } from "@/lib/api/storages";
import type { StoragePageParams } from "@/lib/api/storages";
import { queryKeys } from "@/hooks/queries/keys";
import { locationScopeParams } from "@/module-sdk";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import type { StorageLocationSummary } from "@/types";

/**
 * Names the suggestions are checked against; nobody compares chips with a
 * longer list.
 */
const NAMES_PAGE = 200;

/**
 * Every place standing at a level, whoever it belongs to. A name is unique
 * among its siblings across the whole organization, module-owned and archived
 * places included, so filtering by the list's scope would suggest a name the
 * server refuses, or hang the new place in a module's hidden room.
 */
const EVERY_PLACE: StoragePageParams = {
  usage: "all",
  include_archived: true,
  counts: false,
};

/**
 * The names a new location must not repeat as a suggestion: the top level and
 * the places directly under the chosen parent, not every location there is.
 *
 * `topLevelTotal` is how many places stand at the top of the list the wizard
 * was opened from; with the offered total it says whether there is any
 * structure beyond them.
 */
export function useExistingLocations(parentId?: string | null) {
  const showModuleData = useShowModuleData();
  const scope = locationScopeParams({}, showModuleData);
  const top = useQuery({
    queryKey: [...queryKeys.storages.all, "existing", "top", scope],
    queryFn: () => storagesApi.getPage({ ...scope, top_level: true, limit: 1 }),
  });
  const topNames = useQuery({
    queryKey: [...queryKeys.storages.all, "existing", "top-names"],
    queryFn: () =>
      storagesApi.getPage({
        ...EVERY_PLACE,
        top_level: true,
        limit: NAMES_PAGE,
      }),
  });
  const below = useQuery({
    queryKey: [...queryKeys.storages.all, "existing", "below", parentId],
    queryFn: () =>
      storagesApi.getPage({
        ...EVERY_PLACE,
        parent_id: parentId ?? undefined,
        limit: NAMES_PAGE,
      }),
    enabled: !!parentId,
  });
  const rows: StorageLocationSummary[] = [
    ...(topNames.data?.items ?? []),
    ...(below.data?.items ?? []),
  ];
  return {
    rows,
    topLevelTotal: top.data?.total,
    // If either level fails, the suggestions could offer a name that is taken.
    isError: top.isError || topNames.isError || below.isError,
    error: top.error ?? topNames.error ?? below.error,
    refetch: () => {
      void top.refetch();
      void topNames.refetch();
      if (parentId) void below.refetch();
    },
  };
}
