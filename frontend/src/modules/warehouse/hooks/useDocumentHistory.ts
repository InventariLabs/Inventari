import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useDocuments } from "@/modules/warehouse/hooks/useDocuments";
import {
  useDocumentListContributions,
  useModuleFilters,
} from "@/modules/warehouse/hooks/useDocumentContributions";
import {
  HISTORY_CHIPS,
  HISTORY_PLANNED_STATUSES,
  type HistoryChipKey,
} from "@/modules/warehouse/historyEntry";

const PAGE_SIZE = 50;

/** Completed documents, latest first, by search and kind. Unfinished work is
 * one toggle away, so a plan never reads as done. */
export function useDocumentHistory() {
  const [search, setSearch] = useState("");
  const [chip, setChip] = useState<HistoryChipKey>("all");
  const [planned, setPlanned] = useState(false);
  const moduleFilters = useModuleFilters();
  const [offset, setOffset] = useState(0);
  const deferredSearch = useDeferredValue(search);

  useEffect(() => {
    setOffset(0);
  }, [deferredSearch, chip, planned, moduleFilters.active]);

  const types = HISTORY_CHIPS.find((c) => c.key === chip)?.types;
  const { data, isLoading, isError, error, refetch } = useDocuments({
    search: deferredSearch.trim() || undefined,
    type: types,
    status: planned ? HISTORY_PLANNED_STATUSES : "COMPLETED",
    module_filter:
      moduleFilters.active.length > 0 ? moduleFilters.active : undefined,
    limit: PAGE_SIZE,
    offset,
    // The time each row prints: by document date, a late completion would sit
    // pages back.
    sort_by: planned ? "created_at" : "completed_at",
    sort_order: "desc",
  });

  const entries = useMemo(() => data?.items ?? [], [data]);
  const contributed = useDocumentListContributions(entries, moduleFilters);

  return {
    entries,
    total: data?.total ?? 0,
    isLoading,
    isError,
    error,
    refetch,
    search,
    setSearch,
    chip,
    setChip,
    planned,
    togglePlanned: () => setPlanned((p) => !p),
    // Module columns some row fills, and module filter chips.
    moduleColumns: contributed.columns,
    moduleFilters: contributed.filters,
    isNarrowed:
      search.trim() !== "" || chip !== "all" || moduleFilters.active.length > 0,
    clearFilters: () => {
      setSearch("");
      setChip("all");
      moduleFilters.clear();
    },
    /** The phone's sheet: every filter, and not the search it stands beside. */
    clearSheetFilters: () => {
      setChip("all");
      setPlanned(false);
      moduleFilters.clear();
    },
    skip: offset,
    limit: PAGE_SIZE,
    onPrev: () => setOffset((o) => Math.max(o - PAGE_SIZE, 0)),
    onNext: () =>
      setOffset((o) =>
        o + PAGE_SIZE < (data?.total ?? 0) ? o + PAGE_SIZE : o,
      ),
    onPageChange: (page: number) =>
      setOffset(Math.max(0, (page - 1) * PAGE_SIZE)),
  };
}
