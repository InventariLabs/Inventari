import { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useFilteredList } from "@/hooks/useFilteredList";

const SORT_KEYS = ["created_at", "name", "quantity", "expiry_date"] as const;
export type ItemSortBy = (typeof SORT_KEYS)[number];
type ItemSortOrder = "asc" | "desc";

/** Item list filters: `useFilteredList` with a flat interface. */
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
      // Module chips' keys, comma-separated.
      moduleFilters: { default: "", urlKey: "module_filter" },
      // The default order stays out of the address.
      sortBy: { default: "created_at", urlKey: "sort_by", narrows: false },
      sortOrder: { default: "desc", urlKey: "sort_order", narrows: false },
    },
    { searchDebounceMs: 400, limit: 50 },
  );

  // A hand-typed unknown sort reads as the default.
  const sortBy =
    SORT_KEYS.find((key) => key === f.values.sortBy) ?? "created_at";
  const sortOrder: ItemSortOrder =
    f.values.sortOrder === "asc" ? "asc" : "desc";

  const moduleFilterParam = String(f.values.moduleFilters);
  const activeModuleFilters = useMemo(
    () => moduleFilterParam.split(",").filter(Boolean),
    [moduleFilterParam],
  );

  // Open the filter panel for a URL value only the panel can show and clear (the
  // place); chips and search already show what narrows the list.
  const placeFromLink = !!searchParams.get("location_id");
  const [showFilters, setShowFilters] = useState(placeFromLink);

  // And when a place arrives after mount: a storage link on the same route remounts
  // nothing. Only the place: chips and search are the reader's own clicks and must not
  // open the panel.
  const hadPlaceFromLink = useRef(placeFromLink);
  useEffect(() => {
    if (placeFromLink && !hadPlaceFromLink.current) setShowFilters(true);
    hadPlaceFromLink.current = placeFromLink;
  }, [placeFromLink]);

  return {
    /** True once the reader has typed or ticked something. */
    isNarrowed: f.isNarrowed,
    /** Clears every control this hook owns, for the empty state. */
    clearFilters: f.clearFilters,
    searchInput: f.searchInput,
    setSearchInput: f.setSearchInput,
    search: f.search,
    // Flat interface for the page.
    storageFilter: f.values.storageFilter as string,
    setStorageFilter: (v: string) => f.setFilter("storageFilter", v),
    categoryFilter: f.values.categoryFilter as string,
    setCategoryFilter: (v: string) => f.setFilter("categoryFilter", v),
    expiringFilter: f.values.expiringFilter as boolean,
    // The date chips combine with AND and no product is both soon and past, so turning
    // one on turns the other off.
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
    // Module chips.
    activeModuleFilters,
    toggleModuleFilter: (key: string) =>
      f.setFilter(
        "moduleFilters",
        (activeModuleFilters.includes(key)
          ? activeModuleFilters.filter((k) => k !== key)
          : [...activeModuleFilters, key]
        ).join(","),
      ),
    sortBy,
    sortOrder,
    // Order lives in the address, so Back returns to the same order and scroll.
    setSort: (by: ItemSortBy, order: ItemSortOrder) => {
      f.setFilter("sortBy", by);
      f.setFilter("sortOrder", order);
    },
    /** The list's address write queue, for a param of the screen's own. */
    writeParams: f.writeParams,
    // UI state.
    showFilters,
    setShowFilters,
    skip: f.skip,
    setSkip: f.setSkip,
    limit: f.limit,
    setLimit: f.setLimit,
  };
}
