import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { storagesApi } from "@/lib/api/storages";
import type {
  StorageLocation,
  StorageLocationSummary,
  StorageType,
  Item,
} from "@/types";
import { queryKeys } from "@/hooks/queries/keys";

export function useStorages(
  contextTag?: string,
  options?: {
    excludeModuleContexts?: boolean;
    /**
     * Leaves out the places goods are held back in (a receiving area, a
     * quarantine location): for a picker of where goods are to be kept.
     */
    excludeHeldBack?: boolean;
    enabled?: boolean;
    /**
     * Usage filter, passed to the backend verbatim. The endpoint defaults to
     * internal locations only; 'all' adds the virtual counterparts (consumed,
     * inventory loss, production), which the management screen needs and a
     * picker must not offer.
     */
    usage?: string;
    /**
     * Includes archived rows, hidden by default: for a listing that names where
     * records stand, never for a picker.
     */
    includeArchived?: boolean;
    /**
     * Locations one vertical module may call its own: tagged for it, or holding
     * its records. `contextTag` alone loses the untagged locations its assets
     * stand in, and no filter at all offers Delete on the whole organization.
     */
    moduleScope?: string;
  },
) {
  const scope = options?.moduleScope;
  const usage = options?.usage;
  const includeArchived = options?.includeArchived;
  return useQuery<StorageLocationSummary[]>({
    queryKey: [
      ...(scope
        ? [...queryKeys.storages.all, "module", scope]
        : contextTag
          ? [...queryKeys.storages.all, "context", contextTag]
          : options?.excludeModuleContexts
            ? [...queryKeys.storages.all, "exclude-module-contexts"]
            : queryKeys.storages.all),
      // A full-usage list and the internal-only default must not share a cache
      // entry.
      ...(usage ? ["usage", usage] : []),
      ...(includeArchived ? ["archived"] : []),
      ...(options?.excludeHeldBack ? ["kept"] : []),
    ],
    queryFn: () => {
      const params: NonNullable<Parameters<typeof storagesApi.getAll>[0]> = {};
      if (scope) params.module_scope = scope;
      else if (contextTag) params.context_tag = contextTag;
      else if (options?.excludeModuleContexts)
        params.exclude_module_contexts = true;
      if (usage) params.usage = usage;
      if (includeArchived) params.include_archived = true;
      if (options?.excludeHeldBack) params.exclude_held_back = true;
      return storagesApi.getAll(
        Object.keys(params).length > 0 ? params : undefined,
      );
    },
    enabled: options?.enabled ?? true,
  });
}

// Kept here as the name every caller uses.
import { useStoragesTree } from "@/module-sdk";

export { useStoragesTree };

export function useStorageTypes() {
  return useQuery<StorageType[]>({
    queryKey: queryKeys.storages.types,
    queryFn: () => storagesApi.getStorageTypes(),
  });
}

/**
 * Half of "does this organization track expiry": whether any location of its
 * own has a storage type that watches it (a fridge, a freezer). The other half,
 * whether records carry dates, comes from the overview.
 *
 * Do not decide by this one alone: `useTracksExpiry` puts the two together.
 */
export function useStorageTypesTrackExpiry(): boolean {
  const { data: types, isError: typesFailed } = useStorageTypes();
  const expiryTypeIds = (types ?? [])
    .filter(
      (type) =>
        type.behavior_mode === "EXPIRY" || type.behavior_mode === "FREEZING",
    )
    .map((type) => type.id);
  // One question, asked as the total of a one-row page, and only when some kind
  // watches expiry.
  const { data: used, isError: usedFailed } = useQuery({
    queryKey: [...queryKeys.storages.all, "of-types", expiryTypeIds],
    queryFn: () =>
      storagesApi.getPage({
        type_ids: expiryTypeIds,
        counts: false,
        limit: 1,
      }),
    enabled: expiryTypeIds.length > 0,
  });

  // This flag hides the expiry views, so a failed request must not turn it
  // false.
  if (typesFailed || usedFailed) return true;
  return (used?.total ?? 0) > 0;
}

export function useStorage(id: string) {
  return useQuery<StorageLocation>({
    queryKey: queryKeys.storages.detail(id),
    queryFn: () => storagesApi.getById(id),
    enabled: !!id,
  });
}

/**
 * The products standing in a place; `includeInside` adds those of every place
 * below it, still in one request.
 */
export function useStorageItems(
  storageId: string,
  includeInside = false,
  excludeModuleContexts = false,
) {
  return useQuery<Item[]>({
    // Under the place's own key, so a change to its products refreshes both.
    queryKey: [
      ...queryKeys.storages.items(storageId),
      ...(includeInside ? ["inside"] : []),
      ...(excludeModuleContexts ? ["general"] : []),
    ],
    queryFn: () =>
      storagesApi.getItems(storageId, { includeInside, excludeModuleContexts }),
    enabled: !!storageId,
    // Ticking the box keeps the list on screen until the wider one arrives.
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: "always",
  });
}
