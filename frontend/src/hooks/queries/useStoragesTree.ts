import { useQuery } from "@tanstack/react-query";
import { storagesApi } from "@/lib/api/storages";
import { queryKeys } from "@/hooks/queries/keys";
import type { StorageLocationNode } from "@/types";

interface TreeOptions {
  excludeModuleContexts?: boolean;
  /** The levels below this place instead of from the roots. */
  parentId?: string;
  /** How many levels to read; the last carries `children_count` and no
   *  children. Without it the whole tree comes back. */
  depth?: number;
  /** False skips the record counts (they read zero): the aggregate behind
   *  them runs over everything below the places answered. */
  counts?: boolean;
  /** Also counts each place's distinct products, in `subtree_products_count`. */
  products?: boolean;
  enabled?: boolean;
}

/**
 * The organization's locations as a tree, whole or one level at a time (`depth`,
 * `parentId`). Core: every module moving goods needs it.
 */
export function useStoragesTree(usage?: string, options?: TreeOptions) {
  return useQuery<StorageLocationNode[]>({
    // Exclusion and usage scope are part of the cache key: different results.
    queryKey: [
      ...queryKeys.storages.tree,
      ...(options?.excludeModuleContexts ? ["exclude-module-contexts"] : []),
      ...(usage ? ["usage", usage] : []),
      ...(options?.parentId ? ["parent", options.parentId] : []),
      ...(options?.depth ? ["depth", options.depth] : []),
      ...(options?.counts === false ? ["no-counts"] : []),
      ...(options?.products ? ["products"] : []),
    ],
    queryFn: () => storagesApi.getTree(usage, options),
    enabled: options?.enabled ?? true,
  });
}
