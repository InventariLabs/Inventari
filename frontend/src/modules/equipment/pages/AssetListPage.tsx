import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Monitor, X } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { Button } from "@/components/ui/Button";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import ImportEquipmentModal from "@/modules/equipment/components/ImportEquipmentModal";
import { BulkReturnModal } from "@/modules/equipment/components/BulkReturnModal";
import { GettingStarted } from "@/components/ui/GettingStarted";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Pagination, PhoneList, TableOrCards, useCanPurge } from "@/module-sdk";
import { QueryError } from "@/components/ui/QueryResult";
import { AssetBulkActionsBar } from "@/modules/equipment/components/AssetBulkActionsBar";
import { selectedLabelTarget } from "@/modules/equipment/lib/printTarget";
import { AssetListHeaderActions } from "@/modules/equipment/components/AssetListHeaderActions";
import { AssetPhoneRow } from "@/modules/equipment/components/AssetPhoneRow";
import { AssetListTop } from "@/modules/equipment/components/AssetListTop";
import { ClearableFilterBadge } from "@/modules/equipment/components/ClearableFilterBadge";
import { useAssetImage } from "@/modules/equipment/hooks/useAssetImage";
import { useLocationLabel } from "@/modules/equipment/hooks/useLocationLabel";
import { AssetTable } from "@/modules/equipment/components/AssetTable";
import { ArchivedAssetList } from "@/modules/equipment/components/ArchivedAssetList";
import { PurgeOffHint } from "@/modules/shared/components/PurgeOffHint";
import { ArchivedEmptyState } from "@/modules/equipment/components/ArchivedEmptyState";
import { AssetConfirmDialogs } from "@/modules/equipment/components/AssetConfirmDialogs";
import { BulkEditDialogs } from "@/modules/equipment/components/BulkEditDialogs";
import { useAssetSelecting } from "@/modules/equipment/hooks/useAssetSelecting";
import { useAssetListActions } from "@/modules/equipment/hooks/useAssetListActions";

/**
 * What an empty list says: the narrowing that emptied it, most specific
 * first. A phrase alone is "nothing matches" — the first-run state belongs to
 * an empty register, which has its own screen.
 */
function emptyHeading(
  t: TFunction,
  f: {
    statusFilter: string;
    statusLabel: string;
    checkedOut: boolean;
    hasListFilters: boolean;
  },
) {
  if (f.statusFilter) {
    return t("equipment:list.empty_filtered_status", { status: f.statusLabel });
  }
  if (f.checkedOut) return t("equipment:list.empty_filtered_checked_out");
  if (f.hasListFilters) return t("equipment:list.empty_filtered");
  return t("equipment:list.no_results");
}

/**
 * The chips beside the count that say what narrows the list beyond the
 * filter panel, each with its own way out. The retired one arrives from the
 * overview's fleet rows, which leave out retired assets nobody holds.
 */
function FilterBadges({
  statusLabel,
  onClearStatus,
  hideRetired,
  onShowRetired,
  checkedOut,
  onClearCheckedOut,
}: {
  statusLabel: string;
  onClearStatus: () => void;
  hideRetired: boolean;
  onShowRetired: () => void;
  checkedOut: boolean;
  onClearCheckedOut: () => void;
}) {
  const { t } = useTranslation("equipment");
  return (
    <>
      {statusLabel && (
        <ClearableFilterBadge
          label={statusLabel}
          clearLabel={t("list.clear_filter", "Clear status filter")}
          onClear={onClearStatus}
        />
      )}
      {hideRetired && (
        <ClearableFilterBadge
          label={t("list.retired_hidden")}
          clearLabel={t("list.show_retired")}
          onClear={onShowRetired}
        />
      )}
      {checkedOut && (
        <ClearableFilterBadge
          label={t("status.deployed")}
          clearLabel={t("list.clear_checked_out", "Clear checked-out filter")}
          onClear={onClearCheckedOut}
        />
      )}
    </>
  );
}

/**
 * How many matches sit on other pages, said only once the whole page is
 * selected: "Only this page is selected" describes that selection and nothing
 * smaller, and one tap on the rest of the page's rows is always available.
 */
function pastPage(
  allMatching: boolean,
  selected: ReadonlySet<string>,
  items: readonly unknown[],
  total: number,
): number {
  return allMatching || selected.size < items.length
    ? 0
    : Math.max(0, total - items.length);
}

/** Nothing narrows the list, it has been read, and it holds nothing: the
 *  register itself is empty, and the export is of the whole register. */
function holdsNothing(total: number, ...unsettled: unknown[]): boolean {
  return total === 0 && !unsettled.some(Boolean);
}

export default function AssetListPage() {
  const { t } = useTranslation("equipment");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("equipment");
  const canPurge = useCanPurge();
  const [showImport, setShowImport] = useState(false);

  const list = useAssetListActions();
  const {
    search,
    listTab,
    selectedIds,
    selectedCount,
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
    returnableCount,
    showBulkPurgeConfirm,
    setShowBulkPurgeConfirm,
    restoreTarget,
    setRestoreTarget,
    purgeTarget,
    setPurgeTarget,
    bulkEditAction,
    setBulkEditAction,
    statusFilter,
    handleStatusFilter,
    checkedOut,
    handleCheckedOutChange,
    hideRetired,
    handleHideRetiredChange,
    locationFilter,
    categoryFilter,
    clearFiltersAndSearch,
    sort,
    sortDir,
    handleSortChange,
    isLoading,
    error,
    refetch,
    archivedLoading,
    archiveError,
    refetchArchived,
    items,
    equipmentArchived,
    hasSelection,
    skip,
    limit,
    total,
    onPrev,
    onNext,
    resetPagination,
    archivedPagination,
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
  } = list;

  const assetImage = useAssetImage();
  const locationLabel = useLocationLabel(items.map((i) => i.location_id));

  const {
    isPhone,
    selecting,
    start: startSelecting,
    stop: stopSelecting,
  } = useAssetSelecting({ listTab, selectedCount, clearSelection });

  const hasListFilters = Boolean(
    statusFilter ||
    checkedOut ||
    hideRetired ||
    locationFilter ||
    categoryFilter,
  );
  const registerEmpty = holdsNothing(
    total,
    isLoading,
    error,
    search,
    hasListFilters,
  );
  // The archive's bulk bar holds the one action that needs the purge right.
  const selectable =
    canWrite &&
    (listTab === "active"
      ? items.length > 0
      : canPurge && equipmentArchived.length > 0);
  const statusLabel = statusFilter
    ? t(`status.${statusFilter.toLowerCase()}` as const)
    : "";

  /**
   * On a filtered list that runs past one page, "Select All" was a promise the
   * button could not keep.
   *
   * The select branch keeps the page/all distinction — it is real there: only
   * this page's ticks move. The deselect branch clears the whole selection,
   * exactly what the bulk bar's X button does, so it borrows that button's
   * words: one action, one name (UI_GUIDELINES §14.4). "Deselect page" beside
   * a "Clear selection" X was the same click wearing two labels.
   *
   * Each branch calls `t` with a literal key: the i18n gate reads the call
   * sites, and a ternary *inside* `t()` hides every key it chooses between.
   * The arrow keeps the branching out of this component's complexity budget.
   */
  const selectionLabel = (() => {
    const pageScoped = total > items.length;
    if (selectedIds.size === items.length) {
      return t("common:actions.clearSelection");
    }
    return pageScoped ? t("actions.select_page") : t("actions.select_all");
  })();

  const handleClearFilters = () => {
    clearFiltersAndSearch();
    resetPagination();
  };

  useEffect(() => {
    setHeader({
      actions: (
        <AssetListHeaderActions
          canWrite={canWrite}
          registerEmpty={registerEmpty}
          onExport={handleExport}
          onImport={() => setShowImport(true)}
          selection={{
            offered: selectable,
            active: selecting,
            onStart: startSelecting,
            onStop: stopSelecting,
          }}
        />
      ),
    });
  }, [
    setHeader,
    handleExport,
    canWrite,
    registerEmpty,
    selectable,
    selecting,
    startSelecting,
    stopSelecting,
  ]);

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="equipment" />
      <AssetListTop list={list} />

      {hasSelection && canWrite && (
        <AssetBulkActionsBar
          selectedCount={selectedCount}
          unreachedMatches={pastPage(allMatching, selectedIds, items, total)}
          matchingTotal={total}
          allMatching={allMatching}
          onSelectAllMatching={selectAllMatching}
          listTab={listTab}
          onBulkRetire={() => setShowBulkRetireConfirm(true)}
          onBulkArchive={() => setShowBulkArchiveConfirm(true)}
          onBulkReturn={openBulkReturn}
          canReturn={returnableCount > 0}
          onBulkPrintLabels={handleBulkPrintLabels}
          printTarget={selectedLabelTarget(items, selectedIds)}
          onBulkPurge={() => setShowBulkPurgeConfirm(true)}
          onBulkChangeStatus={() => setBulkEditAction("change_status")}
          onBulkChangeLocation={() => setBulkEditAction("change_location")}
          onBulkAssignTo={() => setBulkEditAction("assign_to")}
          onClearSelection={clearSelection}
        />
      )}

      {listTab === "active" && (
        <>
          {error ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <LoadingSpinner />
          ) : items.length === 0 && !search && !hasListFilters ? (
            <GettingStarted
              moduleName="equipment"
              icon={Monitor}
              description={t("list.gettingStarted.description")}
              steps={[
                {
                  title: t("list.gettingStarted.step1.title"),
                  description: t("list.gettingStarted.step1.description"),
                  ctaLabel: t("list.gettingStarted.step1.cta"),
                  ctaTo: "/equipment/add",
                },
                {
                  title: t("list.gettingStarted.stepImport.title"),
                  description: t("list.gettingStarted.stepImport.description"),
                  ctaLabel: t("list.gettingStarted.stepImport.cta"),
                  onCta: () => setShowImport(true),
                },
                {
                  title: t("list.gettingStarted.step2.title"),
                  description: t("list.gettingStarted.step2.description"),
                },
                {
                  title: t("list.gettingStarted.step3.title"),
                  description: t("list.gettingStarted.step3.description"),
                },
              ]}
            />
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <Monitor size={48} className="text-on-muted/40 mb-4" />
              <h3 className="text-base md:text-lg font-semibold text-on mb-1">
                {emptyHeading(t, {
                  statusFilter,
                  statusLabel,
                  checkedOut,
                  hasListFilters,
                })}
              </h3>
              {(hasListFilters || search) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3.5 md:mt-5"
                  leftIcon={<X size={14} />}
                  onClick={handleClearFilters}
                >
                  {t("list.clear_filters", "Clear")}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {(!isPhone || selecting) && (
                <div className="flex items-center gap-2 px-1 mb-1">
                  {canWrite && (
                    <Button
                      size="content"
                      type="button"
                      variant="ghost"
                      onClick={toggleSelectAll}
                      className="h-touch md:h-8 px-1.5 text-xs text-on-muted hover:text-on hover:bg-transparent active:bg-transparent"
                    >
                      {selectionLabel}
                    </Button>
                  )}
                  {/* A phone has the count and the filters above the list. */}
                  {!isPhone && (
                    <>
                      <span className="text-xs text-on-muted">
                        {t("list.showing", {
                          count: total,
                          defaultValue: `${total} assets`,
                        })}
                      </span>
                      <FilterBadges
                        statusLabel={statusLabel}
                        onClearStatus={() => handleStatusFilter("")}
                        hideRetired={hideRetired}
                        onShowRetired={() => handleHideRetiredChange(false)}
                        checkedOut={checkedOut}
                        onClearCheckedOut={() => handleCheckedOutChange(false)}
                      />
                    </>
                  )}
                </div>
              )}
              {/* A table from `md:` up, rows on a phone. */}
              <TableOrCards
                table={
                  <AssetTable
                    items={items}
                    selectable={canWrite}
                    selectedIds={selectedIds}
                    onToggleSelect={toggleSelect}
                    onToggleSelectAll={toggleSelectAll}
                    sort={sort}
                    sortDir={sortDir}
                    onSortChange={handleSortChange}
                    locationLabel={locationLabel}
                  />
                }
                cards={
                  <PhoneList>
                    {items.map((item) => (
                      <AssetPhoneRow
                        key={item.id}
                        item={item}
                        selecting={selecting}
                        isSelected={selectedIds.has(item.id)}
                        onToggleSelect={toggleSelect}
                        image={assetImage(item)}
                        locationName={locationLabel(
                          item.location_id,
                          item.location_name,
                        )}
                        showWarranty={sort === "warranty_until"}
                      />
                    ))}
                  </PhoneList>
                }
              />
              <Pagination
                skip={skip}
                limit={limit}
                total={total}
                onPrev={onPrev}
                onNext={onNext}
              />
            </div>
          )}
        </>
      )}

      {listTab === "archived" && (
        <>
          <PurgeOffHint />
          {archiveError ? (
            <QueryError error={archiveError} onRetry={refetchArchived} />
          ) : archivedLoading ? (
            <LoadingSpinner />
          ) : equipmentArchived.length === 0 ? (
            <ArchivedEmptyState search={search} />
          ) : (
            <ArchivedAssetList
              items={equipmentArchived}
              selectable={canWrite}
              selecting={selecting}
              selectedIds={selectedIds}
              isRestorePending={restoreMutation.isPending}
              isPurgePending={bulkPurgeMutation.isPending}
              onToggleSelect={toggleSelect}
              onRestore={(id) => setRestoreTarget(id)}
              onPurge={(id) => setPurgeTarget(id)}
            />
          )}
          <Pagination {...archivedPagination} />
        </>
      )}

      {showImport && (
        <ImportEquipmentModal onClose={() => setShowImport(false)} />
      )}

      {showBulkReturn && (
        <BulkReturnModal
          selectedCount={selectedCount}
          returnableCount={returnableCount}
          isPending={bulkReturnMutation.isPending}
          onConfirm={handleBulkReturn}
          onClose={() => setShowBulkReturn(false)}
        />
      )}

      <AssetConfirmDialogs
        selectedCount={selectedCount}
        showBulkRetireConfirm={showBulkRetireConfirm}
        showBulkArchiveConfirm={showBulkArchiveConfirm}
        showBulkPurgeConfirm={showBulkPurgeConfirm}
        targets={{ restore: restoreTarget, purge: purgeTarget }}
        archived={equipmentArchived}
        onBulkRetire={handleBulkRetire}
        onBulkArchive={handleBulkArchive}
        onBulkPurge={handleBulkPurge}
        onRestore={handleRestore}
        onSinglePurge={handleSinglePurge}
        onCancelBulkRetire={() => setShowBulkRetireConfirm(false)}
        onCancelBulkArchive={() => setShowBulkArchiveConfirm(false)}
        onCancelBulkPurge={() => setShowBulkPurgeConfirm(false)}
        onCancelRestore={() => setRestoreTarget(null)}
        onCancelPurge={() => setPurgeTarget(null)}
      />

      {bulkEditAction && (
        <BulkEditDialogs
          action={bulkEditAction}
          selectedCount={selectedCount}
          onConfirm={handleBulkEdit}
          onCancel={() => setBulkEditAction(null)}
          isPending={bulkEditMutation.isPending}
        />
      )}
    </div>
  );
}
