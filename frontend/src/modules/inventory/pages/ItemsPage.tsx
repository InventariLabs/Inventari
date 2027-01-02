import { useState, useCallback, useEffect, useMemo } from "react";
import { pageTotal } from "@/modules/inventory/utils/pageTotal";
import { emptiedFromId } from "@/modules/inventory/lib/emptiedFrom";
import type { ItemAggregates, ItemListResponse } from "@/types";
import type { TranslateFn } from "@/types/i18n";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { categoryLabel } from "@/lib/i18nHelpers";

import {
  useHiddenItemCount,
  useItemAggregates,
  useItems,
  useOutOfStockCount,
} from "@/modules/inventory/hooks/useItems";
import type {
  ItemAggregatesParams,
  ItemsParams,
} from "@/modules/inventory/hooks/useItems";
import { useModuleListFilters } from "@/modules/inventory/hooks/useModuleListFilters";
import { useLocationsById, useIsHomeProfile } from "@/module-sdk";
import { useOpenProductParam } from "@/modules/inventory/hooks/useOpenProductParam";
import { useOpenRow } from "@/modules/inventory/hooks/useOpenRow";
import { recordIdsOf, type ListRow } from "@/modules/inventory/lib/packs";
import ProductCard from "@/modules/inventory/components/ProductCard";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import { useItemsPageActions } from "@/modules/inventory/hooks/useItemsPageActions";
import { ItemsPageDialogs } from "@/modules/inventory/components/ItemsPageDialogs";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useItemFilters } from "@/modules/inventory/hooks/useItemFilters";
import { useArchiveTabs } from "@/hooks/useArchiveTabs";
import { Slot } from "@/components/Slot";
import { useModules } from "@/contexts/ModulesContext";
import type { Item } from "@/types";
import ItemsBulkActionBar from "@/modules/inventory/components/items/ItemsBulkActionBar";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { useTracksExpiry } from "@/modules/shared/hooks/useTracksExpiry";
import ItemsContent from "./ItemsPage/ItemsContent";
import ItemsModalsContainer from "./ItemsPage/ItemsModalsContainer";
import { ItemsHeaderActions } from "./ItemsPage/ItemsHeaderActions";
import { ItemsListTop } from "./ItemsPage/ItemsListTop";
import { useCanAddProduct, useCanWrite } from "@/hooks/useCanWrite";
import { isForbiddenError } from "@/lib/errors";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";

/** From this width the table keeps its columns readable beside the card. */
const DOCK_FROM = "(min-width: 1280px)";

/**
 * One builder for both item queries, so the footer sums never drift from the rows: the
 * aggregate query is the list query minus paging and sort. Outside the component for
 * the complexity budget.
 */
function buildItemQueryParams(
  filters: ReturnType<typeof useItemFilters>,
  excludeModuleContexts: boolean,
  templateIds: string[] | undefined,
  perProduct: boolean,
): { listParams: ItemsParams; aggregateParams: ItemAggregatesParams } {
  const aggregateParams: ItemAggregatesParams = {
    search: filters.search || undefined,
    location_id: filters.storageFilter || undefined,
    category_id: filters.categoryFilter || undefined,
    exclude_module_contexts: excludeModuleContexts,
    only_expired: filters.expiredFilter,
    expiring_days: filters.expiringFilter ? 7 : undefined,
    only_low_stock: filters.lowStockFilter || undefined,
    needs_attention: filters.attentionFilter || undefined,
    // Out-of-stock records sit outside the internal-usage default and join only when
    // asked.
    include_empty: filters.usedUpFilter || undefined,
    // A module chip narrows to its templates; undefined while loading, so the list is
    // unchanged.
    template_ids: templateIds?.join(",") || undefined,
  };
  return {
    listParams: {
      ...aggregateParams,
      offset: filters.skip,
      limit: filters.limit,
      sort_by: filters.sortBy,
      sort_order: filters.sortOrder,
      per_product: perProduct || undefined,
    },
    aggregateParams,
  };
}

/**
 * `total` is the list's count (where it stopped, with `total_capped`); `exactTotal` the
 * list's own when it counted to the end, else the footer's, undefined until that
 * arrives.
 */
function itemTotals(
  page: ItemListResponse | undefined,
  aggregates: ItemAggregates | undefined,
  perProduct: boolean,
): { total: number; totalCapped: boolean; exactTotal: number | undefined } {
  const { total, totalCapped } = pageTotal(page);
  const counted = perProduct ? aggregates?.product_count : aggregates?.count;
  return { total, totalCapped, exactTotal: totalCapped ? counted : total };
}

/** "positions", plus the product count when it differs. */
function recordsLabel(
  t: TranslateFn,
  records: number,
  aggregates: ItemAggregates | undefined,
  perProduct: boolean,
) {
  if (perProduct) return t("items:packs.productsWord", { count: records });
  const label = t("items:recordsCount", { count: records });
  const products = aggregates?.product_count;
  return products != null && products !== records
    ? `${label} ${t("items:ofProductsCount", { count: products })}`
    : label;
}

/**
 * The list behind the dashboard's "needs attention" number, as a chip the reader can
 * see and widen.
 */
function attentionChip(
  filters: ReturnType<typeof useItemFilters>,
  label: string,
) {
  return {
    key: "needs_attention",
    label,
    active: filters.attentionFilter,
    onToggle: () => filters.setAttentionFilter(!filters.attentionFilter),
  };
}

/** The two date chips. */
function expiryChips(
  filters: ReturnType<typeof useItemFilters>,
  expiringLabel: string,
  expiredLabel: string,
) {
  return [
    {
      key: "expiring",
      label: expiringLabel,
      active: filters.expiringFilter,
      onToggle: () => filters.setExpiringFilter(!filters.expiringFilter),
    },
    {
      key: "expired",
      label: expiredLabel,
      active: filters.expiredFilter,
      onToggle: () => filters.setExpiredFilter(!filters.expiredFilter),
    },
  ];
}

/**
 * Places the two date chips, offered where the workspace keeps dates (as statistics
 * screens do). That answer arrives late, so they stand last and no chip moves under a
 * tap. An address already naming a date filter leads with them, where a phone shows the
 * pressed one. Decided once per visit, so a tap reorders nothing.
 */
function useDateChips(
  filters: ReturnType<typeof useItemFilters>,
  t: TranslateFn,
) {
  const tracksExpiry = useTracksExpiry();
  const [namedByAddress] = useState(
    () => filters.expiringFilter || filters.expiredFilter,
  );
  return (chips: ReturnType<typeof expiryChips>) => {
    const dates = expiryChips(
      filters,
      t("items:onlyExpiring"),
      t("items:stats.expired"),
    );
    if (namedByAddress) return [...dates, ...chips];
    return tracksExpiry ? [...chips, ...dates] : chips;
  };
}

/**
 * The rows' places (and the filtered one), read by id rather than the whole catalogue.
 * Pending until the first answer, and while the previous rows' answer is held after a
 * search, page or chip.
 */
function useRowPlaces(items: Item[], storageFilter: string) {
  const places = useLocationsById([
    ...items.map((item) => item.location_id),
    ...items.map((item) => emptiedFromId(item) ?? ""),
    storageFilter,
  ]);
  const storages = useMemo(() => [...places.byId.values()], [places.byId]);
  return { storages, pending: places.isLoading || places.isPlaceholderData };
}

/**
 * The selected records and their places, so bulk edit can offer a location-tracked
 * field even where the inventory-value switch hides the aggregate. A per-product row
 * stands for all its packs.
 */
function useSelectedRecords(items: ListRow[], selectedRowIds: string[]) {
  return useMemo(() => {
    const rows = items.filter((item) => selectedRowIds.includes(item.id));
    return {
      recordIds: rows.flatMap(recordIdsOf),
      locationIds: rows
        .map((item) => item.location_id)
        .filter((id): id is string => Boolean(id)),
    };
  }, [items, selectedRowIds]);
}

export default function ItemsPage() {
  const { t } = useTranslation(["items", "categories", "common", "labels"]);
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("items");
  const canAddProduct = useCanAddProduct();
  const { enabledModules } = useModules();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  // Selection mode belongs to the list, so its trigger is in the header sheet; below
  // 1024px it is the only way to the bulk bar.
  const [selectionMode, setSelectionMode] = useState(false);
  const [showBulkEdit, setShowBulkEdit] = useState(false);
  // `?import=1` (the settings data card's link) opens the wizard, but only for
  // `items:write`, as the card does.
  const [showImportModal, setShowImportModal] = useState(
    () => canWrite && searchParams.get("import") === "1",
  );
  // Grouping by category replaces the retired stats inventory report; off by default.
  const [groupByCategory, setGroupByCategory] = useState(false);
  const [consumeDialogItem, setConsumeDialogItem] = useState<Item | null>(null);

  const filters = useItemFilters();
  const { activeModuleFilters } = filters;
  const moduleFilters = useModuleListFilters(
    "items",
    enabledModules,
    activeModuleFilters,
    filters.toggleModuleFilter,
  );

  // Changing which rows are shown clears the selection, so bulk actions never hit ids
  // the reader cannot see.
  useEffect(() => {
    setSelectedItemIds((prev) => (prev.length === 0 ? prev : []));
  }, [
    filters.search,
    filters.storageFilter,
    filters.categoryFilter,
    filters.expiringFilter,
    filters.expiredFilter,
    filters.lowStockFilter,
    filters.usedUpFilter,
    filters.attentionFilter,
    filters.skip,
    filters.limit,
    filters.sortBy,
    filters.sortOrder,
    activeModuleFilters,
    moduleFilters.templateIds,
  ]);

  const [editingItemId, setEditingItemId] = useOpenProductParam(
    filters.writeParams,
  );

  const withDateChips = useDateChips(filters, t);

  // The "show module data" setting scopes which rows are offered, not naming: places
  // are read by id, including one for a row whose category is unclaimed but whose
  // location is a module's.
  const excludeModuleContexts = !useShowModuleData();

  const { all: allCategories, scoped: categories } = useScopedCategories(
    filters.categoryFilter || null,
  );

  const categoryOptions = useMemo(
    () => [
      { id: "", name: t("allCategories") },
      ...(categories ?? []).map((c) => ({
        id: c.id,
        name: categoryLabel(t, c.code, c.name),
        icon: c.icon ?? undefined,
      })),
    ],
    [categories, t],
  );

  // A home reads its list by product, not by pack.
  const perProduct = useIsHomeProfile();
  const { listParams, aggregateParams } = buildItemQueryParams(
    filters,
    excludeModuleContexts,
    moduleFilters.templateIds,
    perProduct,
  );
  // The server reads an empty `template_ids` as "no filter", so a chip matching nothing
  // is answered here, without the previous filter's placeholder rows or sums.
  const matchesNothing = moduleFilters.templateIds?.length === 0;
  const listQuery = useItems(listParams, true, { enabled: !matchesNothing });
  const { isLoading, isError, error, refetch } = listQuery;
  // A role may add and import products without reading them: the refusal replaces the
  // list and everything that works on it.
  const refused = isForbiddenError(error);
  const itemsResponse = matchesNothing ? undefined : listQuery.data;
  const isPlaceholderData = listQuery.isPlaceholderData && !matchesNothing;
  const aggregatesQuery = useItemAggregates(aggregateParams, {
    enabled: !matchesNothing,
  });
  // With a chip on, an empty list is the filter's answer, so the controls stay to undo
  // it.
  const { isNarrowed } = filters;

  const items = useMemo(() => itemsResponse?.items ?? [], [itemsResponse]);
  const card = useOpenRow(items);
  // A row that leaves the list (deleted, or gone before a batch answer) leaves the
  // selection too, so the bar never claims a row no checkbox can clear.
  const visibleItemIds = useMemo(
    () => new Set(items.map((item) => item.id)),
    [items],
  );
  const selection = useSelectedRecords(items, selectedItemIds);
  useEffect(() => {
    if (selectedItemIds.length === 0) return;
    setSelectedItemIds((prev) => {
      const next = prev.filter((id) => visibleItemIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [visibleItemIds, selectedItemIds.length]);
  const rowPlaces = useRowPlaces(items, filters.storageFilter);
  const aggregates = matchesNothing ? undefined : aggregatesQuery.data;
  const { total, totalCapped, exactTotal } = itemTotals(
    itemsResponse,
    aggregates,
    perProduct,
  );
  const hiddenCount = useHiddenItemCount(
    excludeModuleContexts,
    isLoading,
    exactTotal,
    isNarrowed,
    perProduct || undefined,
  );
  const outOfStockCount = useOutOfStockCount(
    aggregateParams,
    listQuery.isSuccess && !matchesNothing ? total : undefined,
    filters.searchInput !== filters.search || listQuery.isPlaceholderData,
  );
  // No narrowing tools over an empty account; they return with a row, or when the
  // reader narrows and needs to widen again.
  const showControls = isLoading || total > 0 || isNarrowed;
  // Their room stays held either way: the tabs share the row with them.
  const usedUpChip = {
    key: "used_up",
    label: t("showUsedUp"),
    active: filters.usedUpFilter,
    onToggle: () => filters.setUsedUpFilter(!filters.usedUpFilter),
  };
  // The archive is a state of this list, so the tabs stay without tools: an account
  // with only archived products still reaches them.
  const archiveTabs = useArchiveTabs("active", (tab) => {
    if (tab === "archived") navigate("/inventory/items/archived");
  });
  const chips = showControls
    ? withDateChips([
        attentionChip(filters, t("needsAttention")),
        {
          key: "low_stock",
          label: t("onlyLowStock"),
          active: filters.lowStockFilter,
          onToggle: () => filters.setLowStockFilter(!filters.lowStockFilter),
        },
        usedUpChip,
        {
          key: "group_by_category",
          label: t("groupByCategory"),
          active: groupByCategory,
          onToggle: () => setGroupByCategory((prev) => !prev),
        },
        ...moduleFilters.chips,
      ])
    : // An empty default view is exactly the state a consumed record
      // A consumed record leaves an empty default view: the used-up chip stays, so the
      // way back does not depend on other rows.
      [usedUpChip];

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedItemIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  }, []);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedItemIds([]);
  }, []);

  const handlePrevPage = useCallback(() => {
    filters.setSkip(Math.max(0, filters.skip - filters.limit));
  }, [filters]);

  const handleNextPage = useCallback(() => {
    filters.setSkip(filters.skip + filters.limit);
  }, [filters]);

  const handleLimitChange = useCallback(
    (limit: number) => filters.setLimit(limit),
    [filters],
  );

  const {
    consumeMutation,
    handleConsume,
    handleSwipeExit,
    handleBulkDelete,
    bulkDelete,
    handleExport,
  } = useItemsPageActions({
    items,
    storageFilter: filters.storageFilter,
    exportParams: aggregateParams,
    storages: rowPlaces.storages,
    setConsumeDialogItem,
  });

  useEffect(() => {
    setHeader({
      actions: (
        <ItemsHeaderActions
          selectionMode={selectionMode}
          canWrite={canWrite}
          canAddProduct={canAddProduct}
          hasRows={total > 0}
          listFailed={isError}
          refused={refused}
          onExitSelectionMode={exitSelectionMode}
          onOpenCategories={() => navigate("/inventory/categories")}
          onSelectItems={() => setSelectionMode(true)}
          onImport={() => setShowImportModal(true)}
          onExport={handleExport}
          onAddProduct={() => navigate("/inventory/items/add")}
        />
      ),
    });
  }, [
    setHeader,
    handleExport,
    navigate,
    selectionMode,
    exitSelectionMode,
    total,
    isError,
    refused,
    canWrite,
    canAddProduct,
  ]);

  const itemsFilters = useMemo(
    () => ({
      skip: filters.skip,
      limit: filters.limit,
      sortBy: filters.sortBy,
      sortOrder: filters.sortOrder,
    }),
    [filters.skip, filters.limit, filters.sortBy, filters.sortOrder],
  );

  // The arrows above the list and the line under it turn the same pages.
  const paging = {
    skip: filters.skip,
    limit: filters.limit,
    total,
    // The list stopped counting at `total` — see `Pagination`.
    totalCapped,
    onPrev: handlePrevPage,
    onNext: handleNextPage,
  };

  return (
    <div className="space-y-4 md:space-y-6 max-md:space-y-3">
      <ReadOnlyNotice module="items" />
      <Slot name="items_page_header_extra" />

      <ItemsPageDialogs
        bulkDeleteIds={bulkDelete.ids}
        onBulkDelete={bulkDelete.mutateAsync}
        onBulkDeleteCancel={bulkDelete.cancel}
        consumeDialogItem={consumeDialogItem}
        onConsume={async (item, ...answer) => {
          await consumeMutation.mutateAsync(item.id, ...answer);
          setConsumeDialogItem(null);
        }}
        onConsumeCancel={() => setConsumeDialogItem(null)}
      />

      <ItemsListTop
        paging={paging}
        refused={refused}
        filters={filters}
        chips={chips}
        moduleChips={moduleFilters.chips}
        showControls={showControls}
        archiveTabs={archiveTabs}
        categoryOptions={categoryOptions}
        groupByCategory={groupByCategory}
        onGroupByCategory={setGroupByCategory}
        count={isError || !showControls ? undefined : exactTotal}
        countLabel={recordsLabel(t, exactTotal ?? 0, aggregates, perProduct)}
        // An empty list says what is hidden itself.
        hiddenCount={total > 0 ? (hiddenCount ?? 0) : 0}
      />

      <ItemsContent
        canWrite={canWrite}
        canAddProduct={canAddProduct}
        failure={isError ? { error } : undefined}
        isLoading={isLoading}
        itemsResponse={itemsResponse}
        items={items}
        paging={paging}
        aggregates={aggregates}
        groupByCategory={groupByCategory}
        hiddenCount={hiddenCount}
        outOfStock={{ count: outOfStockCount, show: usedUpChip.onToggle }}
        hasFilters={isNarrowed}
        onClearFilters={filters.clearFilters}
        isPlaceholderData={isPlaceholderData}
        // No place is printed while pending; "Unknown" is for a place the answer does
        // not hold.
        storages={rowPlaces.pending ? undefined : rowPlaces.storages}
        categories={allCategories}
        filters={{
          ...itemsFilters,
          searchInput: filters.searchInput,
          setSearchInput: filters.setSearchInput,
        }}
        enabledModules={enabledModules}
        selectedItemIds={selectedItemIds}
        selectionMode={selectionMode}
        openItemId={card.openRow?.id}
        onItemClick={card.open}
        onConsume={handleConsume}
        onSwipeExit={handleSwipeExit}
        onToggleSelect={handleToggleSelect}
        onSelectAll={setSelectedItemIds}
        onSortChange={filters.setSort}
        onRefetch={refetch}
        onLimitChange={handleLimitChange}
      />

      <ItemsBulkActionBar
        canWrite={canWrite}
        selectedIds={selection.recordIds}
        selectedRows={selectedItemIds.length}
        totalInResult={exactTotal ?? 0}
        enabledModules={enabledModules}
        isPendingDelete={bulkDelete.isPending}
        onClearSelection={() => setSelectedItemIds([])}
        onBulkEdit={() => setShowBulkEdit(true)}
        onBulkDelete={() =>
          handleBulkDelete(selection.recordIds, (deletedIds) =>
            setSelectedItemIds((prev) =>
              prev.filter((id) => !deletedIds.includes(id)),
            ),
          )
        }
      />

      {card.openRow && (
        <ProductCard
          item={card.openRow}
          onClose={card.close}
          onEdit={() => setEditingItemId(card.openRow!.id)}
          dockFrom={DOCK_FROM}
        />
      )}

      <ItemsModalsContainer
        editingItemId={editingItemId}
        setEditingItemId={setEditingItemId}
        showBulkEdit={showBulkEdit}
        setShowBulkEdit={setShowBulkEdit}
        selectedItemIds={selection.recordIds}
        selectedLocationIds={selection.locationIds}
        setSelectedItemIds={setSelectedItemIds}
        showImportModal={showImportModal}
        setShowImportModal={setShowImportModal}
      />
    </div>
  );
}
