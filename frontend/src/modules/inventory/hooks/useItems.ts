import { useInfiniteQuery } from "@tanstack/react-query";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { itemsApi } from "@/lib/api/items";
import type { Item, ItemAggregates, ItemListResponse } from "@/types";
import { queryKeys } from "@/hooks/queries/keys";

export type ItemsParams = {
  /** One row per product, each carrying `packs`, the records it stands for. */
  per_product?: boolean;
  location_id?: string;
  category_id?: string;
  context_tag?: string;
  exclude_module_contexts?: boolean;
  search?: string;
  expiring_days?: number;
  only_expired?: boolean;
  only_low_stock?: boolean;
  needs_attention?: boolean;
  /**
   * Also return empty records: consuming the last unit files one under the virtual
   * Consumed location, hidden by the internal-usage default. For the "show out of
   * stock" chip.
   */
  include_empty?: boolean;
  offset?: number;
  limit?: number;
  sort_by?: "created_at" | "name" | "quantity" | "expiry_date";
  sort_order?: "asc" | "desc";
  /**
   * Comma-separated product template ids. Neutral on purpose: a module supplies the set
   * and Core does not learn what it means.
   */
  template_ids?: string;
};

/**
 * Items with optional filtering. Params are part of the query key, and invalidating
 * `queryKeys.items.all` reaches all of them.
 */
export function useItems(
  params?: ItemsParams,
  paginated = false,
  options?: { enabled?: boolean },
) {
  return useQuery<ItemListResponse>({
    queryKey: params ? [...queryKeys.items.all, params] : queryKeys.items.all,
    queryFn: () => itemsApi.getAll(params),
    placeholderData: paginated ? keepPreviousData : undefined,
    refetchOnWindowFocus: "always",
    enabled: options?.enabled ?? true,
  });
}

export type ItemAggregatesParams = Omit<
  ItemsParams,
  "offset" | "limit" | "sort_by" | "sort_order"
>;

/**
 * Totals over the whole filtered set (list filters minus paging). Same `items` cache
 * family, so invalidating the list refreshes the sums too.
 */
export function useItemAggregates(
  params?: ItemAggregatesParams,
  options?: { enabled?: boolean },
) {
  return useQuery<ItemAggregates>({
    queryKey: [...queryKeys.items.all, "aggregates", params ?? {}],
    queryFn: () => itemsApi.getAggregates(params),
    refetchOnWindowFocus: "always",
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
  });
}

/**
 * How many rows the module filter hides; 0 until a probe says more. Neither an empty
 * nor a populated list shows it, so a one-row query without the filter runs while the
 * reader has not narrowed the list, and the count is the difference.
 */
export function useHiddenItemCount(
  excludeModuleContexts: boolean,
  isLoading: boolean,
  total: number | undefined,
  isNarrowed: boolean,
  /** Set when the list it is compared with counts products, not records. */
  perProduct?: boolean,
): number {
  const shouldProbe = excludeModuleContexts && !isLoading && !isNarrowed;
  const { data, isError } = useItems(
    { exclude_module_contexts: false, limit: 1, per_product: perProduct },
    true,
    { enabled: shouldProbe },
  );
  // No counter while the reader filters (a stale probe must not speak) or when the
  // probe failed.
  if (!shouldProbe || isError) return 0;
  // With `total` unknown or a capped probe there is no difference to tell; do not claim
  // nothing is hidden.
  if (total === undefined || data?.total_capped) return 0;
  const unfilteredTotal = data?.total ?? 0;
  return Math.max(unfilteredTotal - total, 0);
}

/**
 * How many products an empty list omits as out of stock, under its search and filters.
 * Null until answered, so the list does not say "nothing" first.
 */
export function useOutOfStockCount(
  listParams: ItemAggregatesParams,
  /** The list's total; undefined until the list has answered. */
  listTotal: number | undefined,
  /** The list does not yet answer the search and filters on screen. */
  behind: boolean,
): number | null {
  const enabled = listTotal === 0 && !listParams.include_empty;
  const { data, isError } = useItems(
    { ...listParams, include_empty: true, per_product: true, limit: 1 },
    false,
    { enabled },
  );
  if (!enabled || isError) return 0;
  return behind ? null : (data?.total ?? null);
}

export function useItem(itemId: string) {
  return useQuery<Item>({
    queryKey: queryKeys.items.detail(itemId),
    queryFn: () => itemsApi.getById(itemId),
    enabled: !!itemId,
  });
}

/**
 * The archived product an address points at; asked only after the plain read said
 * "archived".
 */
export function useArchivedItem(itemId: string, enabled: boolean) {
  return useQuery<Item>({
    queryKey: [...queryKeys.items.detail(itemId), "archived"],
    queryFn: () => itemsApi.getById(itemId, { includeArchived: true }),
    enabled: enabled && !!itemId,
  });
}

/**
 * Search products. `storageId` narrows to that place and below before paging, and reads
 * every page. The organization-wide page is ordered by creation, so a shelf's match can
 * fall off it: a "this place first" screen asks for the place separately.
 */
export function useItemSearch(query: string, storageId?: string) {
  return useQuery<ItemListResponse>({
    queryKey: queryKeys.items.search(query, storageId),
    queryFn: () =>
      storageId
        ? itemsApi.searchInside({ search: query, location_id: storageId })
        : itemsApi.getAll({ search: query }),
    enabled: query.length > 0,
  });
}

export function useArchivedItems(params?: {
  /** The previous page's `next_cursor`; none for the first page. */
  cursor?: string;
  limit?: number;
  search?: string;
  /** The organization policy, applied to the archive as to the active list. */
  exclude_module_contexts?: boolean;
}) {
  return useQuery({
    queryKey: params
      ? [...queryKeys.items.archived, params]
      : queryKeys.items.archived,
    queryFn: () => itemsApi.getArchived(params),
    refetchOnWindowFocus: "always",
    placeholderData: params ? keepPreviousData : undefined,
  });
}

export function useItemDetailHistory(itemId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.items.itemHistory(itemId),
    queryFn: ({ pageParam }) => itemsApi.getItemHistory(itemId, 50, pageParam),
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    initialPageParam: undefined as string | undefined,
    enabled: !!itemId,
  });
}
