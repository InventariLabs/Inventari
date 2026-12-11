import { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useFilteredList } from "@/hooks/useFilteredList";

const SORT_KEYS = ["created_at", "name", "quantity", "expiry_date"] as const;
export type ItemSortBy = (typeof SORT_KEYS)[number];
type ItemSortOrder = "asc" | "desc";

/**
 * Item list filters — thin wrapper over the generic `useFilteredList` factory,
 * with a flat interface for the page.
 */
export function useItemFilters() {
  const [searchParams] = useSearchParams();

  const f = useFilteredList(
    {
      storageFilter: { default: "", urlKey: "location_id" },
      categoryFilter: { default: "", urlKey: "category_id" },
      expiringFilter: {
        default: false,
        urlKey: "filter",
        urlValue: "expiring",
      },
      expiredFilter: { default: false, urlKey: "filter", urlValue: "expired" },
      lowStockFilter: {
        default: false,
        urlKey: "filter",
        urlValue: "low-stock",
      },
      usedUpFilter: {
        default: false,
        urlKey: "filter",
        urlValue: "used-up",
      },
      // Expired, expiring soon or running low: the records behind the
      // "needs attention" number on the dashboard and the statistics card.
      attentionFilter: {
        default: false,
        urlKey: "filter",
        urlValue: "needs-attention",
      },
      // The chips enabled modules add, by key, comma-separated.
      moduleFilters: { default: "", urlKey: "module_filter" },
      // The default order stays out of the address.
      sortBy: { default: "created_at", urlKey: "sort_by", narrows: false },
      sortOrder: { default: "desc", urlKey: "sort_order", narrows: false },
    },
    { searchDebounceMs: 400, limit: 50 },
  );

  // An address is typed by hand too: an order the list does not know reads
  // as the default one rather than as a refused request.
  const sortBy =
    SORT_KEYS.find((key) => key === f.values.sortBy) ?? "created_at";
  const sortOrder: ItemSortOrder =
    f.values.sortOrder === "asc" ? "asc" : "desc";

  const moduleFilterParam = String(f.values.moduleFilters);
  const activeModuleFilters = useMemo(
    () => moduleFilterParam.split(",").filter(Boolean),
    [moduleFilterParam],
  );

  // showFilters is pure UI state — not a data filter.
  // Auto-open the filter panel when the URL sets a value that only the panel
  // can show and clear: the place picker. A chip (`filter=`) and the search
  // field already say what narrows the list, and opening the pickers for them
  // put two empty selects between a phone's reader and the first product.
  const placeFromLink = !!searchParams.get("location_id");
  const [showFilters, setShowFilters] = useState(placeFromLink);

  // …and when a place arrives after mount. Following a storage link from a row
  // narrows the list on the route it is already on, so nothing remounts: the
  // list came back shorter with every control still saying "no filters", and
  // the way back to the full list was invisible. Only the place counts here:
  // the panel holds the pickers, while the status chips sit outside it and
  // write ?filter= themselves, and so does the search — the reader's own
  // clicks must not open it.
  const hadPlaceFromLink = useRef(placeFromLink);
  useEffect(() => {
    if (placeFromLink && !hadPlaceFromLink.current) setShowFilters(true);
    hadPlaceFromLink.current = placeFromLink;
  }, [placeFromLink]);

  return {
    /** True once the reader has typed or ticked something. */
    isNarrowed: f.isNarrowed,
    /**
     * The way back from a narrowed list: search, pickers and chips as they
     * were found. The empty state offers it whenever any one of them is on,
     * so it clears every control this hook owns in one click.
     */
    clearFilters: f.clearFilters,
    // Search
    searchInput: f.searchInput,
    setSearchInput: f.setSearchInput,
    search: f.search,
    // Filters (flat interface for backward compatibility)
    storageFilter: f.values.storageFilter as string,
    setStorageFilter: (v: string) => f.setFilter("storageFilter", v),
    categoryFilter: f.values.categoryFilter as string,
    setCategoryFilter: (v: string) => f.setFilter("categoryFilter", v),
    expiringFilter: f.values.expiringFilter as boolean,
    // The two date chips are alternatives: they combine with AND, and no
    // product is both "soon" and "past", so both on read as "No matching
    // products" next to an expired yogurt. Turning one on turns the other off.
    setExpiringFilter: (v: boolean) => {
      if (v) f.setFilter("expiredFilter", false);
      f.setFilter("expiringFilter", v);
    },
    expiredFilter: f.values.expiredFilter as boolean,
    setExpiredFilter: (v: boolean) => {
      if (v) f.setFilter("expiringFilter", false);
      f.setFilter("expiredFilter", v);
    },
    lowStockFilter: f.values.lowStockFilter as boolean,
    setLowStockFilter: (v: boolean) => f.setFilter("lowStockFilter", v),
    usedUpFilter: f.values.usedUpFilter as boolean,
    setUsedUpFilter: (v: boolean) => f.setFilter("usedUpFilter", v),
    attentionFilter: f.values.attentionFilter as boolean,
    setAttentionFilter: (v: boolean) => f.setFilter("attentionFilter", v),
    // Module chips
    activeModuleFilters,
    toggleModuleFilter: (key: string) =>
      f.setFilter(
        "moduleFilters",
        (activeModuleFilters.includes(key)
          ? activeModuleFilters.filter((k) => k !== key)
          : [...activeModuleFilters, key]
        ).join(","),
      ),
    // Sorting
    sortBy,
    sortOrder,
    // The order is part of the address like the narrowing: a product opened
    // from the list and left with Back finds the rows where the reader had
    // put them, not in the default order under the same scroll offset.
    setSort: (by: ItemSortBy, order: ItemSortOrder) => {
      f.setFilter("sortBy", by);
      f.setFilter("sortOrder", order);
    },
    /** The list's address write queue, for a param of the screen's own. */
    writeParams: f.writeParams,
    // UI state
    showFilters,
    setShowFilters,
    // Pagination
    skip: f.skip,
    setSkip: f.setSkip,
    limit: f.limit,
    setLimit: f.setLimit,
  };
}
