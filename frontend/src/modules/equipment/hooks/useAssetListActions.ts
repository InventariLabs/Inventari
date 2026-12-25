import { useState, useMemo, useCallback, useEffect } from "react";
import { useFilteredList } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { useEquipmentAssets } from "@/modules/equipment/hooks/useEquipmentAssets";
import {
  useBulkRetireEquipment,
  useBulkArchiveEquipment,
  useBulkReturnEquipment,
  useBulkPurgeEquipment,
  useRestoreEquipment,
  useBulkEditAssets,
  useRetireMatchingAssets,
  useArchiveMatchingAssets,
} from "@/modules/equipment/hooks/useEquipment";
import { ReadableError, extractApiError } from "@/lib/errors";
import { itemsApi } from "@/lib/api/items";
import {
  onePreparedAtATime,
  showExportProgress,
} from "@/modules/shared/lib/exportProgress";
import { labelsApi } from "@/lib/api/labels";
import { downloadBlob } from "@/utils/helpers";
import { getTodayFilename } from "@/utils/formatters";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { getEquipmentMeta } from "@/modules/equipment/components/assetUtils";
import {
  bulkReturnPayload,
  bulkReturnedText,
  type BulkReturnChoice,
} from "@/modules/equipment/components/checkinConditions";
import {
  bulkFailureDetail,
  type BulkRowError,
} from "@/modules/equipment/components/bulkOutcome";
import type {
  AssetFilter,
  BulkPurgeError,
  EquipmentSortDir,
  EquipmentSortKey,
} from "@/modules/equipment/api/equipment_assets";

const ASSET_STATUSES = [
  "AVAILABLE",
  "DEPLOYED",
  "MAINTENANCE",
  "OUT_OF_USE",
  "RETIRED",
] as const;
type AssetStatus = (typeof ASSET_STATUSES)[number];
type ListTab = "active" | "archived";

const PAGE_SIZE = 50;

export { ASSET_STATUSES };

const SORT_KEYS: readonly EquipmentSortKey[] = [
  "created_at",
  "name",
  "warranty_until",
  "location",
  "purchase_price",
];

/** The filters the Archive tab cannot honour. */
const ARCHIVE_IGNORES = [
  "status",
  "checked_out",
  "hide_retired",
  "location",
  "category",
] as const;

/**
 * The list's search (`?q=`), filters, tab, order and page, all read from the
 * address on every render. The module's own navigation ("Assets" in the module
 * bar, a location card's link) replaces the search string without unmounting
 * this page, and the screen follows it; a reload, a shared link and Back land
 * on the same narrowed list.
 */
function useAssetListAddress() {
  const list = useFilteredList(
    {
      status: { default: "" },
      // "checked out" = assets with an open assignment, as the dashboard
      // tile links here.
      checkedOut: { default: false, urlKey: "checked_out" },
      // The fleet cards link here with the retired assets nobody holds left
      // out, as they are left out of the numbers the card shows.
      hideRetired: { default: false, urlKey: "hide_retired" },
      location: { default: "" },
      category: { default: "" },
      tab: { default: "active", narrows: false },
      sort: { default: "created_at", narrows: false },
      sortDir: { default: "desc", urlKey: "sort_dir", narrows: false },
    },
    { limit: PAGE_SIZE, urlSearchKey: "q", searchDebounceMs: 300 },
  );
  const { setFilter, writeParams } = list;

  const statusFilter =
    ASSET_STATUSES.find((status) => status === list.values.status) ?? "";
  const listTab: ListTab =
    list.values.tab === "archived" ? "archived" : "active";
  const sort =
    SORT_KEYS.find((key) => key === list.values.sort) ?? "created_at";
  const sortDir: EquipmentSortDir =
    list.values.sortDir === "asc" ? "asc" : "desc";

  // The status segment is one control for every status-like narrowing, so a
  // pick drops the address's checked-out flag along with the old status.
  const handleStatusFilter = (status: AssetStatus | "") => {
    setFilter("status", status);
    setFilter("checkedOut", false);
    setFilter("hideRetired", false);
  };

  const clearLocationAndCategory = () => {
    setFilter("location", "");
    setFilter("category", "");
  };

  // The explicit order for the dropdown; the table headers toggle.
  const applySort = (key: EquipmentSortKey, dir: EquipmentSortDir) => {
    setFilter("sort", key);
    setFilter("sortDir", dir);
  };

  // The Archive tab answers a different question — what the module archived
  // — and narrows by none of these. A param it cannot honour is dropped from
  // the address however that tab is reached, the tab click or a typed
  // ?tab=archived: a narrowing the screen does not apply must not survive in
  // the address that gets copied.
  const unhonoured =
    listTab === "archived" &&
    Boolean(
      statusFilter ||
      list.values.checkedOut ||
      list.values.hideRetired ||
      list.values.location ||
      list.values.category,
    );
  useEffect(() => {
    if (!unhonoured) return;
    writeParams((next) => {
      for (const key of ARCHIVE_IGNORES) next.delete(key);
    });
  }, [unhonoured, writeParams]);

  return {
    list,
    statusFilter,
    handleStatusFilter,
    checkedOut: list.values.checkedOut,
    handleCheckedOutChange: (value: boolean) => setFilter("checkedOut", value),
    hideRetired: list.values.hideRetired,
    handleHideRetiredChange: (value: boolean) =>
      setFilter("hideRetired", value),
    locationFilter: list.values.location,
    handleLocationFilter: (value: string) => setFilter("location", value),
    categoryFilter: list.values.category,
    setCategoryFilter: (value: string) => setFilter("category", value),
    // The empty state's "Clear" undoes everything that narrowed the list,
    // the phrase included.
    clearFiltersAndSearch: list.clearFilters,
    clearLocationAndCategory,
    listTab,
    writeListTab: (tab: ListTab) => setFilter("tab", tab),
    sort,
    sortDir,
    applySort,
    handleSortChange: (key: EquipmentSortKey) =>
      applySort(key, sort === key && sortDir === "asc" ? "desc" : "asc"),
  };
}

/**
 * The archive as the toolbar's search box narrows it. The phrase counts only
 * while the archived tab is on screen: typed over the active list it belongs
 * to that list, and re-asking the archive on every keystroke would be work
 * for a tab nobody is reading. Coming back with a phrase still in the box
 * narrows the archive then. The archive pages by the last row seen, so a new
 * phrase — or coming back to the tab — starts it from its first page: a
 * position in one answer means nothing in another.
 */
function useArchivedListing(
  listTab: ListTab,
  list: ReturnType<typeof useFilteredList>,
) {
  const archivedSearch = listTab === "archived" ? list.search : "";
  // The one address holds one position: the tab on screen's.
  const paging = {
    page: listTab === "archived" ? list.page : 0,
    cursor: listTab === "archived" ? list.cursor : undefined,
    goNext: list.goNext,
    goPrev: list.goPrev,
  };

  const { data, isLoading, error, isPlaceholderData, refetch } = useQuery({
    queryKey: [
      ...queryKeys.equipment.assets.list({}),
      "archived",
      archivedSearch,
      paging.cursor ?? null,
    ],
    queryFn: async () => {
      return itemsApi.getArchived({
        module_scope: "equipment",
        search: archivedSearch || undefined,
        cursor: paging.cursor,
        limit: PAGE_SIZE,
      });
    },
    placeholderData: keepPreviousData,
  });

  const { goNext } = paging;
  const nextCursor = data?.next_cursor;
  // The cursor on screen belongs to the page it came with; while the next
  // page loads the old rows are still shown, and their cursor must not be
  // taken for the new page's.
  const onNext = useCallback(() => {
    if (!isPlaceholderData) goNext(nextCursor);
  }, [isPlaceholderData, goNext, nextCursor]);

  return {
    archivedSearch,
    data,
    isLoading,
    error,
    refetch: () => void refetch(),
    // The page bar, ready to spread onto Pagination.
    pagination: {
      skip: paging.page * PAGE_SIZE,
      limit: PAGE_SIZE,
      total: data?.total ?? 0,
      keyset: { rows: data?.items?.length ?? 0, hasNext: Boolean(nextCursor) },
      onPrev: paging.goPrev,
      onNext,
    },
  };
}

/** The equipment list's export, from its first notice to the download. */
async function downloadEquipmentExport(t: TFunction): Promise<void> {
  try {
    toast.loading(t("common:actions.exporting"), { id: "eq-export" });
    const blob = await itemsApi.exportXlsx(
      { context_tag: "equipment", location_usage: "any" },
      showExportProgress(t, "eq-export"),
    );
    downloadBlob(blob, `equipment_${getTodayFilename()}.xlsx`);
    toast.success(
      t("common:actions.exportSuccess", {
        defaultValue: "Export completed!",
      }),
      { id: "eq-export" },
    );
  } catch (error) {
    toast.error(
      extractApiError(
        error,
        t("common:actions.exportError", { defaultValue: "Export error" }),
      ),
      { id: "eq-export" },
    );
  }
}

export function useAssetListActions() {
  const { t } = useTranslation("equipment");
  // The filters the address holds, handed on to the page as they are.
  const address = useAssetListAddress();
  const {
    statusFilter,
    checkedOut,
    hideRetired,
    locationFilter,
    categoryFilter,
    listTab,
    writeListTab,
    sort,
    sortDir,
    list,
  } = address;
  const { search } = list;
  const skip = listTab === "active" ? list.skip : 0;

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // The selection is a set of ids from one page. This flag widens it to
  // "everything the filters match": the server runs retire/archive over the
  // filter itself, so the eleven assets on the next page are no longer out
  // of reach. Any touch of a checkbox narrows it back to the page.
  const [allMatching, setAllMatching] = useState(false);
  const [showBulkRetireConfirm, setShowBulkRetireConfirm] = useState(false);
  const [showBulkArchiveConfirm, setShowBulkArchiveConfirm] = useState(false);
  const [showBulkReturn, setShowBulkReturn] = useState(false);
  const [showBulkPurgeConfirm, setShowBulkPurgeConfirm] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<string | null>(null);
  const [bulkEditAction, setBulkEditAction] = useState<
    "change_status" | "change_location" | "assign_to" | null
  >(null);

  // What the list shows and what a whole-set action covers are one scope.
  const scope = useMemo<AssetFilter>(
    () => ({
      search: search || undefined,
      category_id: categoryFilter || undefined,
      location_id: locationFilter || undefined,
      status: statusFilter || undefined,
      checked_out: checkedOut,
      hide_retired: hideRetired,
    }),
    [
      search,
      categoryFilter,
      locationFilter,
      statusFilter,
      checkedOut,
      hideRetired,
    ],
  );

  const { data, isLoading, error, refetch } = useEquipmentAssets({
    ...scope,
    checked_out: checkedOut || undefined,
    sort,
    sort_dir: sortDir,
    offset: skip,
    limit: list.limit,
  });

  // The selection goes with the result set: ids a new one no longer shows
  // are the stale-selection lie behind bulk actions aimed at rows the reader
  // cannot see.
  useEffect(() => {
    setSelectedIds(new Set());
    setAllMatching(false);
  }, [
    search,
    categoryFilter,
    locationFilter,
    statusFilter,
    checkedOut,
    hideRetired,
    sort,
    sortDir,
  ]);

  const onNext = () => {
    if (list.skip + list.limit < (data?.total ?? 0)) list.onNext();
  };

  const {
    archivedSearch,
    data: archivedItems,
    isLoading: archivedLoading,
    error: archiveError,
    refetch: refetchArchived,
    pagination: archivedPagination,
  } = useArchivedListing(listTab, list);

  const bulkRetireMutation = useBulkRetireEquipment();
  const bulkArchiveMutation = useBulkArchiveEquipment();
  const bulkReturnMutation = useBulkReturnEquipment();
  const bulkPurgeMutation = useBulkPurgeEquipment();
  const restoreMutation = useRestoreEquipment();
  const bulkEditMutation = useBulkEditAssets();
  const retireMatchingMutation = useRetireMatchingAssets();
  const archiveMatchingMutation = useArchiveMatchingAssets();

  // status / checked-out filters are applied server-side by the
  // module endpoint — no client-side slicing over a single page.
  // Memoised because the selection helpers below derive from it: a fresh []
  // on every render would rebuild them on every render too.
  const items = useMemo(() => data?.items ?? [], [data]);

  const equipmentArchived = useMemo(
    () => archivedItems?.items ?? [],
    [archivedItems],
  );

  // Batch endpoints report failures by item id; the reader knows assets by
  // name. Both lists feed the map because purge and restore act on archived
  // rows while the rest act on live ones.
  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const asset of [...items, ...equipmentArchived]) {
      map.set(asset.id, asset.name);
    }
    return map;
  }, [items, equipmentArchived]);

  // "1 udanych, 1 błędów": one flat string cannot inflect two numbers, so
  // the two tallies are two counted sentences, joined here.
  const bulkOutcomeText = useCallback(
    (done: number, errors: number) =>
      `${t("list.bulk_done", { count: done })}, ${t("list.bulk_failed", {
        count: errors,
      })}`,
    [t],
  );

  const failureDetail = useCallback(
    (errors: BulkRowError[]) =>
      bulkFailureDetail(errors, nameById, (count) =>
        t("list.bulk_failed_more", { count }),
      ),
    [nameById, t],
  );

  // Returning means closing an open assignment, so only assets that are out
  // can be returned. The selection is not filtered for the reader — the modal
  // says how many of the selected rows the operation will touch.
  const returnableIds = useMemo(
    () =>
      items
        .filter((i) => selectedIds.has(i.id) && Boolean(i.holder_name))
        .map((i) => i.id),
    [items, selectedIds],
  );

  function toggleSelect(id: string) {
    setAllMatching(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    setAllMatching(false);
    if (selectedIds.size === items.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  }

  function clearSelection() {
    setAllMatching(false);
    setSelectedIds(new Set());
  }

  function selectAllMatching() {
    setSelectedIds(new Set(items.map((i) => i.id)));
    setAllMatching(true);
  }

  // A page turn starts a new page with an empty selection:
  // selectedIds spans the whole list while the checkboxes show one server
  // page, so keeping ids across a turn made "select all" compare a
  // cross-page count with the current page's length — a checkbox that lies.
  // setSelectedIds directly: clearSelection is a new function every render
  // and in the dependency array would turn this effect into a loop.
  useEffect(() => {
    setSelectedIds(new Set());
    setAllMatching(false);
  }, [skip, archivedPagination.skip, listTab, archivedSearch]);

  const handleExport = useCallback(
    () => onePreparedAtATime("eq-export", () => downloadEquipmentExport(t)),
    [t],
  );

  // The five handlers below are confirm-dialog `onConfirm`s, and each returns
  // its promise: the dialog waits for the answer instead of closing on the
  // click. It stays open on a refused request, and on the answers that come
  // back `200` having changed nothing — a `ReadableError` carries the reason
  // there, since the request itself did not fail. Rows that did change are
  // reported as before and the dialog closes over them.
  // Over the whole set the server sorts the deployed ones out row by row;
  // over a page the client already knows which rows it can spare the trip.
  const retireSelected = async () => {
    if (allMatching) {
      return retireMatchingMutation.mutateAsync(scope);
    }
    const deployableIds = items
      .filter((i) => getEquipmentMeta(i).status !== "DEPLOYED")
      .filter((i) => selectedIds.has(i.id))
      .map((i) => i.id);
    if (deployableIds.length === 0) {
      throw new ReadableError(t("detail.cannot_retire_deployed"));
    }
    return bulkRetireMutation.mutateAsync(deployableIds);
  };

  const handleBulkRetire = async () => {
    const result = await retireSelected();
    if (result.retired === 0 && result.errors.length > 0) {
      throw new ReadableError(failureDetail(result.errors));
    }
    if (result.errors.length > 0) {
      toast.warning(bulkOutcomeText(result.retired, result.errors.length), {
        description: failureDetail(result.errors),
      });
    } else {
      toast.success(t("list.bulk_retired", { count: result.retired }));
    }
    clearSelection();
    setShowBulkRetireConfirm(false);
  };

  // archiving is the soft delete; retiring only sets the status.
  const handleBulkArchive = async () => {
    const result = allMatching
      ? await archiveMatchingMutation.mutateAsync(scope)
      : await bulkArchiveMutation.mutateAsync([...selectedIds]);
    if (result.archived === 0 && result.errors.length > 0) {
      throw new ReadableError(failureDetail(result.errors));
    }
    if (result.errors.length > 0) {
      toast.warning(bulkOutcomeText(result.archived, result.errors.length), {
        description: failureDetail(result.errors),
      });
    } else {
      toast.success(t("list.bulk_archived", { count: result.archived }));
    }
    clearSelection();
    setShowBulkArchiveConfirm(false);
  };

  // Equipment was the one list in this workspace mode nothing could be
  // printed from, while a single asset's label sits on its detail screen.
  const handleBulkPrintLabels = useCallback(async () => {
    const codes = items
      .filter((i) => selectedIds.has(i.id))
      .map((i) => i.label_code)
      .filter((code): code is string => Boolean(code));

    if (codes.length === 0) {
      toast.error(t("list.print_no_labels"));
      return;
    }

    try {
      const blob = await labelsApi.exportPng({
        shortCodes: codes,
        width: 50,
        height: 24,
      });
      downloadBlob(blob, `equipment_labels_${codes.length}.png`);
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t("qr.downloadFailed", "Failed to download QR labels"),
        ),
      );
    }
  }, [items, selectedIds, t]);

  const openBulkReturn = useCallback(() => {
    if (returnableIds.length === 0) {
      toast.error(t("bulk_return.none_out"));
      return;
    }
    setShowBulkReturn(true);
  }, [returnableIds, t]);

  // One checkin condition for the whole batch, and only the assets that are
  // actually out — the rest would come back as "no active assignment".
  const handleBulkReturn = (choice: BulkReturnChoice) => {
    bulkReturnMutation.mutate(bulkReturnPayload(returnableIds, choice), {
      onSuccess: (result) => {
        if (result.errors.length > 0) {
          toast.warning(
            bulkOutcomeText(result.checked_in, result.errors.length),
            { description: failureDetail(result.errors) },
          );
        } else {
          toast.success(
            bulkReturnedText(t, result.checked_in, choice.condition),
          );
        }
        clearSelection();
        setShowBulkReturn(false);
      },
    });
  };

  // The backend message is English prose meant for logs. When it carries a
  // blocker code, say it in the user's language and name what holds the asset.
  const purgeRejectionText = (rejected: BulkPurgeError): string => {
    // Named `blocked`, not `count`: i18next reads `count` as a plural selector
    // and would demand _one/_few/_many variants for a number that only ever
    // appears in brackets.
    const blocked = (rejected.blocks ?? []).reduce(
      (sum, block) => sum + Number(block.count ?? 0),
      0,
    );
    if (rejected.code === "PURGE_BLOCKED_DOCUMENTS") {
      return t("list.purge_blocked_documents", { blocked });
    }
    if (rejected.code === "PURGE_BLOCKED_STOCK_TAKES") {
      return t("list.purge_blocked_stock_takes", { blocked });
    }
    return rejected.error;
  };

  const handleBulkPurge = async () => {
    const result = await bulkPurgeMutation.mutateAsync([...selectedIds]);
    if (result.purged === 0 && result.errors.length > 0) {
      throw new ReadableError(purgeRejectionText(result.errors[0]));
    }
    if (result.errors.length > 0) {
      toast.warning(bulkOutcomeText(result.purged, result.errors.length), {
        description: failureDetail(result.errors),
      });
    } else {
      toast.success(t("list.bulk_purged", { count: result.purged }));
    }
    clearSelection();
    setShowBulkPurgeConfirm(false);
  };

  const handleRestore = async (itemId: string) => {
    await restoreMutation.mutateAsync(itemId);
    toast.success(t("detail.restored"));
    setRestoreTarget(null);
  };

  const handleSinglePurge = async (itemId: string) => {
    const result = await bulkPurgeMutation.mutateAsync([itemId]);
    if (result.purged === 0) {
      throw new ReadableError(
        result.errors[0]
          ? purgeRejectionText(result.errors[0])
          : t("list.purge_failed"),
      );
    }
    toast.success(t("detail.purged"));
    setPurgeTarget(null);
  };

  const handleBulkEdit = (
    editAction: string,
    editData: Record<string, unknown>,
  ) => {
    bulkEditMutation.mutate(
      {
        item_ids: [...selectedIds],
        action: editAction as "change_status" | "change_location" | "assign_to",
        data: editData,
      },
      {
        onSuccess: (result) => {
          if (result.errors.length > 0) {
            toast.warning(
              bulkOutcomeText(result.updated, result.errors.length),
              { description: failureDetail(result.errors) },
            );
          } else {
            // A hand-out names who holds the assets now: "updated" says
            // neither that they left nor with whom.
            toast.success(
              editAction === "assign_to"
                ? t("list.bulk_assigned", {
                    count: result.updated,
                    name: editData.assigned_to_name,
                  })
                : t("list.bulk_edited", { count: result.updated }),
            );
          }
          clearSelection();
          setBulkEditAction(null);
        },
      },
    );
  };

  return {
    ...address,
    search: list.searchInput,
    setSearch: list.setSearchInput,
    setListTab: (v: string) => {
      const tab = v as ListTab;
      writeListTab(tab);
      if (tab === "archived") {
        clearSelection();
      }
    },
    selectedIds,
    // How many records the next action will touch — the page's ticks, or
    // everything the filters match.
    selectedCount: allMatching ? (data?.total ?? 0) : selectedIds.size,
    allMatching,
    selectAllMatching,
    toggleSelect,
    toggleSelectAll,
    clearSelection,
    showBulkRetireConfirm,
    setShowBulkRetireConfirm,
    showBulkArchiveConfirm,
    setShowBulkArchiveConfirm,
    showBulkReturn,
    setShowBulkReturn,
    openBulkReturn,
    handleBulkPrintLabels,
    returnableCount: returnableIds.length,
    showBulkPurgeConfirm,
    setShowBulkPurgeConfirm,
    restoreTarget,
    setRestoreTarget,
    purgeTarget,
    setPurgeTarget,
    bulkEditAction,
    setBulkEditAction,
    isLoading,
    error,
    refetch,
    archivedLoading,
    archiveError,
    refetchArchived,
    items,
    equipmentArchived,
    hasSelection: selectedIds.size > 0,
    skip,
    limit: list.limit,
    total: data?.total ?? 0,
    hasMore: data?.has_more ?? false,
    onPrev: list.onPrev,
    onNext,
    resetPagination: list.resetPagination,
    archivedPagination,
    bulkRetireMutation,
    bulkArchiveMutation,
    bulkReturnMutation,
    bulkPurgeMutation,
    restoreMutation,
    bulkEditMutation,
    handleExport,
    handleBulkRetire,
    handleBulkArchive,
    handleBulkReturn,
    handleBulkPurge,
    handleRestore,
    handleSinglePurge,
    handleBulkEdit,
  };
}
