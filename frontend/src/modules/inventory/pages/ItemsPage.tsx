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
} from "@/modules/inventory/hooks/useItems";
import type {
  ItemAggregatesParams,
  ItemsParams,
} from "@/modules/inventory/hooks/useItems";
import { useModuleListFilters } from "@/modules/inventory/hooks/useModuleListFilters";
import { useLocationsById } from "@/module-sdk";
import { useOpenProductParam } from "@/modules/inventory/hooks/useOpenProductParam";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import { useItemsPageActions } from "@/modules/inventory/hooks/useItemsPageActions";
import { ItemsPageDialogs } from "@/modules/inventory/components/ItemsPageDialogs";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useItemFilters } from "@/modules/inventory/hooks/useItemFilters";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { useArchiveTabs } from "@/hooks/useArchiveTabs";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { LocationCombobox } from "@/module-sdk";
import { Slot } from "@/components/Slot";
import { useModules } from "@/contexts/ModulesContext";
import type { Item } from "@/types";
import ItemsBulkActionBar from "@/modules/inventory/components/items/ItemsBulkActionBar";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { useTracksExpiry } from "@/modules/shared/hooks/useTracksExpiry";
import ItemsContent from "./ItemsPage/ItemsContent";
import ItemsModalsContainer from "./ItemsPage/ItemsModalsContainer";
import { ItemsHeaderActions } from "./ItemsPage/ItemsHeaderActions";
import { ItemsMobileActionsSheet } from "./ItemsPage/ItemsMobileActionsSheet";
import { useCanAddProduct, useCanWrite } from "@/hooks/useCanWrite";
import { isForbiddenError } from "@/lib/errors";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";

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
): { total: number; exactTotal: number | undefined } {
  const { total, totalCapped } = pageTotal(page);
  return { total, exactTotal: totalCapped ? aggregates?.count : total };
}

/** "records", and how many products they are of once that differs. */
function recordsLabel(
  t: TranslateFn,
  records: number,
  aggregates: ItemAggregates | undefined,
) {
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
  const [showMobileActions, setShowMobileActions] = useState(false);
  // The retired stats inventory report grouped by category; the list
  // took that over as a toggle, off by default.
  const [groupByCategory, setGroupByCategory] = useState(false);
  const [thresholdItem, setThresholdItem] = useState<Item | null>(null);
  const [consumeDialogItem, setConsumeDialogItem] = useState<Item | null>(null);
  const [deleteReasonItem, setDeleteReasonItem] = useState<Item | null>(null);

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

  // A product's name opens the product's page — on the desktop table and on a
  // phone card alike, as a click on a record does on every other list. Reading
  // is what a click asks for; the Edit form is the pencil's, and the page's.
  const openProduct = useCallback(
    (item: Item) => navigate(`/inventory/items/${item.id}`),
    [navigate],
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

  const { listParams, aggregateParams } = buildItemQueryParams(
    filters,
    excludeModuleContexts,
    moduleFilters.templateIds,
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
  // The selection covers the rows on screen. A row that leaves the list — its
  // own delete, or one gone before a batch answer arrived — goes from the
  // selection too, so the bar cannot claim a row no checkbox can clear.
  const visibleItemIds = useMemo(
    () => new Set(items.map((item) => item.id)),
    [items],
  );
  // The places the selected records stand in, so a bulk change can offer a
  // field a location tracks even where the inventory-value switch hides the
  // aggregated figure.
  const selectedLocationIds = useMemo(
    () =>
      items
        .filter((item) => selectedItemIds.includes(item.id))
        .map((item) => item.location_id)
        .filter((id): id is string => Boolean(id)),
    [items, selectedItemIds],
  );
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
  const { total, exactTotal } = itemTotals(itemsResponse, aggregates);
  const hiddenCount = useHiddenItemCount(
    excludeModuleContexts,
    isLoading,
    exactTotal,
    isNarrowed,
  );
  // Narrowing tools over an empty account are eight ways to sort nothing and
  // three ways to filter it. They come back the moment there is a row — or the
  // moment the reader narrows the list themselves and needs to widen it again.
  const showControls = isLoading || total > 0 || isNarrowed;
  // The archive is a state of this list, not a place of its own — so the pair
  // of tabs stays even when the narrowing tools go, or an account whose only
  // products are archived would have no way back to them.
  const archiveTabs = useArchiveTabs("active", (tab) => {
    if (tab === "archived") navigate("/inventory/items/archived");
  });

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
    deleteMutation,
    consumeMutation,
    handleConsume,
    handleAddOne,
    handleBringBack,
    handleDelete,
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
    setDeleteReasonItem,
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
          onOpenMobileActions={() => setShowMobileActions(true)}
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
    <div className="space-y-6">
      <ReadOnlyNotice module="items" />
      <Slot name="items_page_header_extra" />

      <ItemsPageDialogs
        deleteReasonItem={deleteReasonItem}
        onDelete={async (item, reason, notes) => {
          // Awaited, so a refused delete leaves the dialog standing with the
          // reason and note as typed instead of closing over nothing.
          await deleteMutation.mutateAsync(item.id, reason, notes);
          setDeleteReasonItem(null);
        }}
        onDeleteCancel={() => setDeleteReasonItem(null)}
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

      {refused ? null : showControls ? (
        <ListControlBar
          primaryTabs={archiveTabs}
          search={{
            value: filters.searchInput,
            onChange: filters.setSearchInput,
            placeholder: t("searchPlaceholder"),
          }}
          filterButton={{
            activeCount:
              (filters.storageFilter ? 1 : 0) +
              (filters.categoryFilter ? 1 : 0) +
              (filters.usedUpFilter ? 1 : 0),
            onClick: () => filters.setShowFilters(!filters.showFilters),
          }}
          secondaryFilters={withDateChips([
            attentionChip(filters, t("needsAttention")),
            {
              key: "low_stock",
              label: t("onlyLowStock"),
              active: filters.lowStockFilter,
              onToggle: () =>
                filters.setLowStockFilter(!filters.lowStockFilter),
            },
            {
              key: "used_up",
              label: t("showUsedUp"),
              active: filters.usedUpFilter,
              onToggle: () => filters.setUsedUpFilter(!filters.usedUpFilter),
            },
            {
              key: "group_by_category",
              label: t("groupByCategory"),
              active: groupByCategory,
              onToggle: () => setGroupByCategory((prev) => !prev),
            },
            ...moduleFilters.chips,
          ])}
          resultCount={isError ? undefined : exactTotal}
          // One row per record of stock, not per product: the count says so,
          // and names the products too, the unit a shortage is counted in and
          // a category card says: "6 records · 3 products".
          resultCountLabel={recordsLabel(t, exactTotal ?? 0, aggregates)}
          primaryAction={
            /* Eight options do not need a search box, but they do not need the
             full width of a 1920px screen either. The bar's own slot keeps
             the sort control off its own band. */
            <NativeSelect
              wrapperClassName="w-fit max-w-xs"
              aria-label={t("sort.label")}
              className="text-xs"
              value={`${filters.sortBy}_${filters.sortOrder}`}
              onChange={(e) => {
                const parts = e.target.value.split("_");
                const order = parts.pop() as "asc" | "desc";
                const by = parts.join("_") as typeof filters.sortBy;
                filters.setSort(by, order);
              }}
            >
              <option value="created_at_desc">{t("sort.newest")}</option>
              <option value="created_at_asc">{t("sort.oldest")}</option>
              <option value="name_asc">{t("sort.nameAsc")}</option>
              <option value="name_desc">{t("sort.nameDesc")}</option>
              <option value="quantity_asc">{t("sort.quantityAsc")}</option>
              <option value="quantity_desc">{t("sort.quantityDesc")}</option>
              <option value="expiry_date_asc">{t("sort.expiryAsc")}</option>
              <option value="expiry_date_desc">{t("sort.expiryDesc")}</option>
            </NativeSelect>
          }
        />
      ) : (
        <ListControlBar
          primaryTabs={archiveTabs}
          // An empty default view is exactly the state a consumed record
          // leaves behind, and the narrowing tools are gone with it — keep
          // the one chip that asks whether something is hiding, so the way
          // back does not depend on other rows existing.
          secondaryFilters={[
            {
              key: "used_up",
              label: t("showUsedUp"),
              active: filters.usedUpFilter,
              onToggle: () => filters.setUsedUpFilter(!filters.usedUpFilter),
            },
          ]}
        />
      )}

      {filters.showFilters && (
        <div
          id="items-domain-filters"
          className="field-row grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-4 p-3 sm:p-4 bg-surface-card rounded-xl border border-border animate-in slide-in-from-top-2 duration-200"
        >
          <LocationCombobox
            label={t("table.location")}
            title={t("table.location")}
            creatable={false}
            value={filters.storageFilter}
            onChange={filters.setStorageFilter}
            placeholder={t("allPlaces")}
            searchPlaceholder={t("common:actions.search")}
            emptyMessage={t("common:noResults")}
            clearable
            clearLabel={t("allPlaces")}
          />
          <SearchableCombobox
            label={t("table.category")}
            title={t("table.category")}
            options={categoryOptions}
            value={filters.categoryFilter}
            onChange={filters.setCategoryFilter}
            placeholder={t("allCategories")}
            searchPlaceholder={t("common:actions.search")}
            emptyMessage={t("common:noResults")}
          />
        </div>
      )}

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
        consumingId={
          consumeMutation.isPending
            ? (consumeMutation.variables?.itemId ?? null)
            : null
        }
        onItemClick={openProduct}
        onConsume={handleConsume}
        onAddOne={handleAddOne}
        onBringBack={handleBringBack}
        onEdit={setEditingItemId}
        onDelete={handleDelete}
        onSwipeExit={handleSwipeExit}
        onToggleSelect={handleToggleSelect}
        onSelectAll={setSelectedItemIds}
        onSortChange={filters.setSort}
        onSetThreshold={setThresholdItem}
        onRefetch={refetch}
        onPrevPage={handlePrevPage}
        onNextPage={handleNextPage}
        onPageChange={handlePageChange}
        onLimitChange={handleLimitChange}
      />

      <ItemsBulkActionBar
        canWrite={canWrite}
        selectedIds={selectedItemIds}
        totalInResult={exactTotal ?? 0}
        enabledModules={enabledModules}
        isPendingDelete={deleteMutation.isPending || bulkDelete.isPending}
        onClearSelection={() => setSelectedItemIds([])}
        onBulkEdit={() => setShowBulkEdit(true)}
        onBulkDelete={() =>
          handleBulkDelete(selectedItemIds, (deletedIds) =>
            setSelectedItemIds((prev) =>
              prev.filter((id) => !deletedIds.includes(id)),
            ),
          )
        }
      />

      <ItemsModalsContainer
        editingItemId={editingItemId}
        setEditingItemId={setEditingItemId}
        thresholdItem={thresholdItem}
        setThresholdItem={setThresholdItem}
        showBulkEdit={showBulkEdit}
        setShowBulkEdit={setShowBulkEdit}
        selectedItemIds={selectedItemIds}
        selectedLocationIds={selectedLocationIds}
        setSelectedItemIds={setSelectedItemIds}
        showImportModal={showImportModal}
        setShowImportModal={setShowImportModal}
      />

      <ItemsMobileActionsSheet
        open={showMobileActions}
        canWrite={canWrite}
        hasRows={total > 0}
        listFailed={isError}
        refused={refused}
        onClose={() => setShowMobileActions(false)}
        onImport={() => setShowImportModal(true)}
        onExport={handleExport}
        onOpenCategories={() => navigate("/inventory/categories")}
        onSelectItems={() => setSelectionMode(true)}
      />
    </div>
  );
}
