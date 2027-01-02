import { useMemo } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { storagesApi, type StoragePageParams } from "@/lib/api/storages";
import { queryKeys } from "@/hooks/queries/keys";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import type { StorageLocationSummary } from "@/types";
import type {
  LocationPickerEmptyReason,
  LocationPickerPurpose,
} from "@/modules/shared/lib/locationPickerOffer";

/**
 * Where a screen's places come from. Screens never load all locations: they
 * search, name the ids they hold, or open a tree branch, and what may be offered
 * is decided here.
 */
export interface LocationScope {
  /** `stock` offers what may hold goods; `general` follows the organization's
   *  module-data policy (`LocationPickerPurpose`). Default `general`. */
  purpose?: LocationPickerPurpose;
  /** One vertical module's own places (tagged for it, or holding its records). */
  moduleScope?: string;
  /**
   * With `moduleScope`, also the untagged places, so a module record can move to
   * a warehouse shelf a document can take from.
   */
  includeUniversal?: boolean;
  /** Places tagged for one module (`__none__`: the untagged ones). */
  contextTag?: string;
  /** `all` reaches the virtual counterparts; the default is internal places. */
  usage?: string;
  /** Archived places too — for a screen that names where records stood. */
  includeArchived?: boolean;
  /** Not the places goods are held back in (a receiving area, a quarantine
   *  location): for a flow that puts goods where they are to be kept. */
  excludeHeldBack?: boolean;
  /** Not the quarantine location, receiving areas staying: for a flow that takes
   *  goods from where they are. */
  excludeQuarantine?: boolean;
}

/** The endpoint's ask for a scope, once the organization's policy is known. */
export function locationScopeParams(
  scope: LocationScope,
  showModuleData: boolean,
): StoragePageParams {
  const params: StoragePageParams = { counts: false };
  if (scope.moduleScope) params.module_scope = scope.moduleScope;
  else if (scope.contextTag) params.context_tag = scope.contextTag;
  else if ((scope.purpose ?? "general") === "stock" || !showModuleData) {
    // A stock flow excludes a module's own places whatever the organization
    // says its lists should mix; a general screen follows the policy.
    params.exclude_module_contexts = true;
  }
  if (scope.usage) params.usage = scope.usage;
  if (scope.includeArchived) params.include_archived = true;
  if (scope.excludeHeldBack) params.exclude_held_back = true;
  if (scope.excludeQuarantine) params.exclude_quarantine = true;
  if (scope.moduleScope && scope.includeUniversal) {
    params.include_universal = true;
  }
  return params;
}

/** The most ids one request names (the endpoint's own cap is 200). */
const NAMING_CHUNK = 100;

type Id = string | null | undefined;

/**
 * The places a screen's rows are in, by id, archived and virtual ones included.
 * One request per hundred ids.
 */
export function useLocationsById(
  ids: ReadonlyArray<Id>,
  options?: { enabled?: boolean },
) {
  // The ids as one string: the array is new on every render, its content is
  // the identity.
  const key = [...new Set(ids.filter((id): id is string => !!id))]
    .sort()
    .join(",");
  const wanted = useMemo(() => (key ? key.split(",") : []), [key]);
  const query = useQuery<StorageLocationSummary[]>({
    queryKey: [...queryKeys.storages.all, "named", key],
    queryFn: async () => {
      const chunks: string[][] = [];
      for (let i = 0; i < wanted.length; i += NAMING_CHUNK) {
        chunks.push(wanted.slice(i, i + NAMING_CHUNK));
      }
      const pages = await Promise.all(
        chunks.map((chunk) =>
          storagesApi.getPage({
            ids: chunk,
            usage: "all",
            include_archived: true,
            counts: false,
            limit: NAMING_CHUNK,
          }),
        ),
      );
      return pages.flatMap((page) => page.items);
    },
    enabled: (options?.enabled ?? true) && wanted.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const byId = useMemo(
    () =>
      new Map((query.data ?? []).map((location) => [location.id, location])),
    [query.data],
  );
  return {
    byId,
    isLoading: query.isLoading,
    /**
     * `byId` still answers the previous ids until the new answer: a missing place
     * may be on its way, not unknown.
     */
    isPlaceholderData: query.isPlaceholderData,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

/** Which of these places a stock flow may still use, asked by id from the pickers' own scope. */
export function useOfferedLocations(
  ids: ReadonlyArray<string | null | undefined>,
  options?: { enabled?: boolean; excludeHeldBack?: boolean },
) {
  const showModuleData = useShowModuleData();
  const wanted = [...new Set(ids.filter((id): id is string => !!id))].sort();
  return useQuery({
    queryKey: [
      ...queryKeys.storages.all,
      "offered",
      wanted.join(","),
      options?.excludeHeldBack ?? false,
    ],
    queryFn: async () =>
      (
        await storagesApi.getPage({
          ...locationScopeParams(
            { purpose: "stock", excludeHeldBack: options?.excludeHeldBack },
            showModuleData,
          ),
          ids: wanted,
          limit: Math.max(wanted.length, 1),
        })
      ).items.map((place) => place.id),
    enabled: (options?.enabled ?? true) && wanted.length > 0,
  });
}

/** One page of the places a scope offers, narrowed by what was typed. */
export function useLocationSearch(
  scope: LocationScope,
  search: string,
  options?: { limit?: number; enabled?: boolean },
) {
  const showModuleData = useShowModuleData();
  const params = {
    ...locationScopeParams(scope, showModuleData),
    q: search || undefined,
    limit: options?.limit ?? 30,
  };
  return useQuery({
    queryKey: [...queryKeys.storages.all, "search", params],
    queryFn: () => storagesApi.getPage(params),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

/**
 * The offered places a page at a time, for screens listing them as rows (pickers
 * use `useLocationSearch`). Counts are asked only when printed.
 */
export function useLocationPages(
  scope: LocationScope,
  options: { search?: string; counts?: boolean; limit?: number } = {},
) {
  const showModuleData = useShowModuleData();
  const params = {
    ...locationScopeParams(scope, showModuleData),
    counts: options.counts ?? false,
    q: options.search || undefined,
    limit: options.limit ?? 50,
  };
  return useInfiniteQuery({
    queryKey: [...queryKeys.storages.all, "pages", params],
    queryFn: ({ pageParam }) =>
      storagesApi.getPage({ ...params, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last) =>
      last.has_more ? last.offset + last.items.length : undefined,
    placeholderData: keepPreviousData,
  });
}

/**
 * What a scope offers without listing it: count, first two, and why when none;
 * for "add a location first" or a single default.
 */
export function useLocationOffer(
  scope: LocationScope = {},
  options?: { enabled?: boolean },
) {
  const showModuleData = useShowModuleData();
  const params = {
    ...locationScopeParams(scope, showModuleData),
    limit: 2,
  };
  const offered = useQuery({
    queryKey: [...queryKeys.storages.all, "offer", params],
    queryFn: () => storagesApi.getPage(params),
    enabled: options?.enabled ?? true,
  });
  const purpose = scope.purpose ?? "general";
  const nothingOffered = offered.data !== undefined && offered.data.total === 0;
  // Probe without the module-data exclusion. Only `general`: stock flows exclude
  // module places by purpose, so the setting would reveal nothing.
  const needsProbe =
    nothingOffered &&
    purpose === "general" &&
    !showModuleData &&
    !scope.moduleScope &&
    !scope.contextTag;
  const hidden = useQuery({
    queryKey: [...queryKeys.storages.all, "offer-hidden", scope.usage ?? ""],
    queryFn: () =>
      storagesApi.getPage({
        usage: scope.usage,
        include_archived: scope.includeArchived || undefined,
        counts: false,
        limit: 1,
      }),
    enabled: needsProbe,
  });

  let emptyReason: LocationPickerEmptyReason | null = null;
  if (nothingOffered) {
    if (!needsProbe) emptyReason = "nothing-to-offer";
    else if (hidden.data !== undefined) {
      emptyReason =
        hidden.data.total > 0 ? "module-data-hidden" : "nothing-to-offer";
    }
  }
  return {
    /** How many places the scope offers; `undefined` until it answers. */
    total: offered.data?.total,
    /** The first two, enough to default to the only one there is. */
    first: offered.data?.items ?? [],
    emptyReason,
    isLoading: offered.isLoading,
    isError: offered.isError,
    error: offered.error,
    refetch: () => void offered.refetch(),
  };
}
