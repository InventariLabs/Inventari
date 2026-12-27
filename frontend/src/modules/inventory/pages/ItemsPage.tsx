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
 * One builder for both item queries, so the footer sums can never drift from
 * the rows above them: the aggregate query is the list query minus
 * paging and sort. Lives outside the component because every `||` here would
 * count against ItemsPage's complexity budget.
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
    // The "show out of stock" chip: records with nothing left sit outside the
    // internal-usage default, so they only join the rows when asked for.
    include_empty: filters.usedUpFilter || undefined,
    // A module chip narrows to the templates it answered with; while its
    // answer is loading this is undefined, so the list stays as it was.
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
 * The list's count (where it stopped, if it stopped — `total_capped`) and
 * the exact count for the places that name one: the list's own when it
 * counted to the end, else the footer's — undefined until the footer
 * arrives rather than the number the list stopped at.
 */
function itemTotals(
  page: ItemListResponse | undefined,
  aggregates: ItemAggregates | undefined,
  perProduct: boolean,
): { total: number; exactTotal: number | undefined } {
  const { total, totalCapped } = pageTotal(page);
  const counted = perProduct ? aggregates?.product_count : aggregates?.count;
  return { total, exactTotal: totalCapped ? counted : total };
}

/** "positions", and how many different products they are of once that differs. */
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
 * The list behind the "needs attention" number the dashboard and the
 * statistics card show. A chip of its own, so a reader who followed the
 * number sees the list is narrowed and can widen it.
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
 * Puts the two date chips in their place in the chip row.
 *
 * They are offered where the workspace keeps dates — the same decision the
 * statistics screens read. That answer arrives after the row is drawn, so
 * they stand last: a chip already on screen does not move out from under a
 * tap. An address that names a date filter (a statistics card's link, Back)
 * has no answer to wait for: the two lead the row from the first paint, where
 * a phone shows the pressed one. Decided once per visit, so that a tap on a
 * chip reorders nothing.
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
 * Where the rows on screen stand, read by id: the page needs the places it
 * shows (and the one the filter names), not the organization's catalogue.
 *
 * Pending while the first answer is on its way, and while the answer for the
 * previous rows is held in its place: after a search, a page or a chip the
 * new rows' places are still to come.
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
 * The records behind the selected rows, and the places they stand in, so a
 * bulk change can offer a field a location tracks even where the
 * inventory-value switch hides the aggregated figure. A row of a per-product
 * list stands for every pack of its product.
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
  // Selection mode is a property of the list, so its trigger lives in the
  // header sheet — not on a single card. Below 1024px there is no
  // other way to reach the bulk bar.
  const [selectionMode, setSelectionMode] = useState(false);
  const [showBulkEdit, setShowBulkEdit] = useState(false);
  // `?import=1` opens the wizard straight away, as the data card in settings
  // links here. Only for a role the wizard would actually serve — the
  // card hides itself behind `items:write`, so a deep link must not reopen
  // the door the card just closed.
  const [showImportModal, setShowImportModal] = useState(
    () => canWrite && searchParams.get("import") === "1",
  );
  // The retired stats inventory report grouped by category; the list
  // took that over as a toggle, off by default.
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

  // The selection covers the rows on screen. A page, a filter, the sort or
  // the search that changes which rows those are must not leave ids selected
  // where the reader cannot see them, behind a count that still says they are
  // coming on the next bulk action.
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

  // The organization decides whether the general lists carry module-owned
  // data (Settings → General). That answer scopes what this page *offers* —
  // the rows the query asks for. It does not scope naming: the places of the
  // rows on screen are read by id, including one the products query kept
  // because its category is unclaimed while its location belongs to a module.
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

  // A home reads its list by product: how much bacon there is, not how many
  // packs it came in.
  const perProduct = useIsHomeProfile();
  const { listParams, aggregateParams } = buildItemQueryParams(
    filters,
    excludeModuleContexts,
    moduleFilters.templateIds,
    perProduct,
  );
  // A module chip that answered with an empty set matches nothing, and the
  // server reads an empty `template_ids` as "no filter" — so the page gives
  // that answer itself instead of asking, and shows none of the rows or sums
  // the previous filter left behind as placeholders.
  const matchesNothing = moduleFilters.templateIds?.length === 0;
  const listQuery = useItems(listParams, true, { enabled: !matchesNothing });
  const { isLoading, isError, error, refetch } = listQuery;
  // A role may add and import products without reading them: the refusal
  // stands for the list, and nothing that works on a list stands beside it.
  const refused = isForbiddenError(error);
  const itemsResponse = matchesNothing ? undefined : listQuery.data;
  const isPlaceholderData = listQuery.isPlaceholderData && !matchesNothing;
  const aggregatesQuery = useItemAggregates(aggregateParams, {
    enabled: !matchesNothing,
  });
  // The chips are narrowing as much as the filters are: with one on, an
  // empty list is a filter's answer, and the controls stay to undo it.
  const { isNarrowed } = filters;

  const items = useMemo(() => itemsResponse?.items ?? [], [itemsResponse]);
  // A click on a row opens its card over or beside the list.
  const card = useOpenRow(items);
  // The selection covers the rows on screen. A row that leaves the list — its
  // own delete, or one gone before a batch answer arrived — goes from the
  // selection too, so the bar cannot claim a row no checkbox can clear.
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
  // Footer sums over the whole filtered set — the same params as the list
  // above minus the paging, so the two can never disagree.
  const aggregates = matchesNothing ? undefined : aggregatesQuery.data;
  const { total, exactTotal } = itemTotals(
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
  // Narrowing tools over an empty account are eight ways to sort nothing and
  // three ways to filter it. They come back the moment there is a row — or the
  // moment the reader narrows the list themselves and needs to widen it again.
  const showControls = isLoading || total > 0 || isNarrowed;
  // Their room stays held either way: the tabs share the row with them.
  const usedUpChip = {
    key: "used_up",
    label: t("showUsedUp"),
    active: filters.usedUpFilter,
    onToggle: () => filters.setUsedUpFilter(!filters.usedUpFilter),
  };
  // The archive is a state of this list, not a place of its own — so the pair
  // of tabs stays even when the narrowing tools go, or an account whose only
  // products are archived would have no way back to them.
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
      // leaves behind: the one chip that asks whether something is
      // hiding stays, so the way back does not depend on other rows
      // existing.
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

  const handlePageChange = useCallback(
    (page: number) => {
      filters.setSkip((page - 1) * filters.limit);
    },
    [filters],
  );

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

  return (
    <div className="space-y-4 md:space-y-6 max-md:space-y-3">
      <ReadOnlyNotice module="items" />
      <Slot name="items_page_header_extra" />

      <ItemsPageDialogs
        bulkDeleteIds={bulkDelete.ids}
        onBulkDelete={bulkDelete.mutateAsync}
        onBulkDeleteCancel={bulkDelete.cancel}
        consumeDialogItem={consumeDialogItem}
        onConsume={async (item, quantity, reason, notes) => {
          await consumeMutation.mutateAsync(item.id, quantity, reason, notes);
          setConsumeDialogItem(null);
        }}
        onConsumeCancel={() => setConsumeDialogItem(null)}
      />

      <ItemsListTop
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
        total={total}
        aggregates={aggregates}
        groupByCategory={groupByCategory}
        hiddenCount={hiddenCount}
        outOfStock={{ count: outOfStockCount, show: usedUpChip.onToggle }}
        hasFilters={isNarrowed}
        onClearFilters={filters.clearFilters}
        isPlaceholderData={isPlaceholderData}
        // No place is printed while the places that name the rows are on their
        // way; "Unknown" is for a place the arrived answer does not hold.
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
        onPrevPage={handlePrevPage}
        onNextPage={handleNextPage}
        onPageChange={handlePageChange}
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
