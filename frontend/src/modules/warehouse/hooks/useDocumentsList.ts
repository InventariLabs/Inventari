import { useState, useEffect, useDeferredValue, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useDocuments } from "@/modules/warehouse/hooks/useDocuments";
import {
  useDocumentListContributions,
  useModuleFilters,
} from "@/modules/warehouse/hooks/useDocumentContributions";
import {
  DOCUMENT_TYPES,
  type DocumentDiscrepancyCode,
  type DocumentStatus,
  type DocumentType,
} from "@/modules/warehouse/types";

export type DocumentTypeFilter = "ALL" | DocumentType;
export type DocumentStatusFilter = DocumentStatus | "ALL";
export type DocumentDiscrepancyFilter = DocumentDiscrepancyCode | "ALL";
export type DocumentSortBy = "document_date" | "number" | "type" | "status";
export type DocumentSortOrder = "asc" | "desc";

interface UseDocumentsListOptions {
  /** Fixed page size. Omit to let the width decide the starting value. */
  limit?: number;
}

const STATUSES: readonly DocumentStatus[] = [
  "DRAFT",
  "PENDING_APPROVAL",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
];

/** The filters that live in the URL — and that only this list reads. */
export const FILTER_PARAMS = [
  "type",
  "status",
  "date_from",
  "date_to",
  "partner_id",
] as const;
type UrlFilter = (typeof FILTER_PARAMS)[number];

/** Rows per page: a phone cannot carry the desktop page in one scroll. */
const DESKTOP_PAGE_SIZE = 50;
const NARROW_PAGE_SIZE = 20;

export function useDocumentsList(options: UseDocumentsListOptions = {}) {
  // Only the starting size: a resize must not reset the size or page, and an
  // explicit choice wins.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [limit, setLimit] = useState(
    () => options.limit ?? (isDesktop ? DESKTOP_PAGE_SIZE : NARROW_PAGE_SIZE),
  );
  const [discrepancyFilter, setDiscrepancyFilter] =
    useState<DocumentDiscrepancyFilter>("ALL");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<DocumentSortBy>("document_date");
  const [sortOrder, setSortOrder] = useState<DocumentSortOrder>("desc");
  const [offset, setOffset] = useState(0);
  const moduleFilters = useModuleFilters();
  // Deferred, so typing stays responsive and each keystroke is not a request.
  const deferredSearch = useDeferredValue(search);
  // Type, status, dates and partner are read from the URL on every render, so
  // they survive reload, can be shared and follow a link that swaps the search
  // string under an open list.
  const [searchParams, setSearchParams] = useSearchParams();
  const partnerId = searchParams.get("partner_id");
  const typeParam = searchParams.get("type") as DocumentType;
  const filterTypes: readonly DocumentType[] = DOCUMENT_TYPES;
  const typeFilter: DocumentTypeFilter = filterTypes.includes(typeParam)
    ? typeParam
    : "ALL";
  const statusParam = searchParams.get("status") as DocumentStatus;
  const statusFilter: DocumentStatusFilter = STATUSES.includes(statusParam)
    ? statusParam
    : "ALL";
  const dateFrom = searchParams.get("date_from") ?? "";
  const dateTo = searchParams.get("date_to") ?? "";

  /** Set or drop (empty / "ALL") URL filters, keeping the rest. */
  const writeParams = (values: Partial<Record<UrlFilter, string>>) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(values)) {
          if (value && value !== "ALL") next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  };
  const setTypeFilter = (value: DocumentTypeFilter) =>
    writeParams({ type: value });
  const setStatusFilter = (value: DocumentStatusFilter) =>
    writeParams({ status: value });
  const setDateFrom = (value: string) => writeParams({ date_from: value });
  const setDateTo = (value: string) => writeParams({ date_to: value });
  const clearPartnerFilter = () => writeParams({ partner_id: "" });

  // Reset to page 1 when filters or sorting change
  useEffect(() => {
    setOffset(0);
  }, [
    deferredSearch,
    typeFilter,
    statusFilter,
    discrepancyFilter,
    dateFrom,
    dateTo,
    sortBy,
    sortOrder,
    partnerId,
    moduleFilters.active,
  ]);

  const { data, isLoading, isError, error, refetch } = useDocuments({
    partner_id: partnerId ?? undefined,
    search: deferredSearch || undefined,
    type: typeFilter === "ALL" ? undefined : typeFilter,
    status: statusFilter === "ALL" ? undefined : statusFilter,
    discrepancy_code:
      discrepancyFilter === "ALL" ? undefined : discrepancyFilter,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    module_filter:
      moduleFilters.active.length > 0 ? moduleFilters.active : undefined,
    limit,
    offset,
    sort_by: sortBy,
    sort_order: sortOrder,
  });

  const total = data?.total ?? 0;
  const documents = useMemo(() => data?.items ?? [], [data]);
  const contributed = useDocumentListContributions(documents, moduleFilters);

  /** True when what the reader sees is a narrowed list, not the whole shelf. */
  const isNarrowed =
    Boolean(search) ||
    Boolean(partnerId) ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    typeFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    discrepancyFilter !== "ALL" ||
    moduleFilters.active.length > 0;

  /** Put every filter back to "everything", the partner banner outside the
   * filter bar included. */
  const clearFilters = () => {
    setSearch("");
    setDiscrepancyFilter("ALL");
    moduleFilters.clear();
    writeParams(
      Object.fromEntries(FILTER_PARAMS.map((key) => [key, ""])) as Record<
        UrlFilter,
        string
      >,
    );
  };

  /**
   * Reset what the phone's filter sheet holds; search and partner banner stay.
   * One address write: two in one press would drop each other's.
   */
  const clearSheetFilters = () => {
    setDiscrepancyFilter("ALL");
    setSortBy("document_date");
    setSortOrder("desc");
    moduleFilters.clear();
    writeParams({ type: "", status: "", date_from: "", date_to: "" });
  };

  const onPrev = () => setOffset((o) => Math.max(o - limit, 0));
  const onNext = () => setOffset((o) => (o + limit < total ? o + limit : o));
  // Page numbers are 1-based in the shared pager.
  const onPageChange = (page: number) =>
    setOffset(Math.max(0, (page - 1) * limit));
  const onLimitChange = (next: number) => {
    setLimit(next);
    setOffset(0);
  };

  return {
    documents,
    total,
    isLoading,
    // So a failed load is not shown as an empty list, and can be retried.
    isError,
    error,
    refetch,
    partnerId,
    clearPartnerFilter,
    search,
    typeFilter,
    statusFilter,
    discrepancyFilter,
    dateFrom,
    dateTo,
    // Module columns some row fills, and module filters the server answers.
    moduleColumns: contributed.columns,
    moduleFilters: contributed.filters,
    isNarrowed,
    sortBy,
    sortOrder,
    skip: offset,
    limit,
    setSearch,
    setTypeFilter,
    setStatusFilter,
    setDiscrepancyFilter,
    setDateFrom,
    setDateTo,
    clearFilters,
    clearSheetFilters,
    setSortBy,
    setSortOrder,
    onPrev,
    onNext,
    onPageChange,
    onLimitChange,
  };
}
