import { useState, useEffect } from "react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import ImportEquipmentModal from "@/modules/equipment/components/ImportEquipmentModal";
import { BulkReturnModal } from "@/modules/equipment/components/BulkReturnModal";
import { useCanPurge } from "@/module-sdk";
import { ActiveAssets } from "@/modules/equipment/components/ActiveAssets";
import { ArchivedAssets } from "@/modules/equipment/components/ArchivedAssets";
import { AssetBulkActionsBar } from "@/modules/equipment/components/AssetBulkActionsBar";
import { selectedLabelTarget } from "@/modules/equipment/lib/printTarget";
import { AssetListHeaderActions } from "@/modules/equipment/components/AssetListHeaderActions";
import { AssetListTop } from "@/modules/equipment/components/AssetListTop";
import { AssetConfirmDialogs } from "@/modules/equipment/components/AssetConfirmDialogs";
import { BulkEditDialogs } from "@/modules/equipment/components/BulkEditDialogs";
import { useAssetSelecting } from "@/modules/equipment/hooks/useAssetSelecting";
import { useAssetListActions } from "@/modules/equipment/hooks/useAssetListActions";

/**
 * Matches on other pages, only once the whole page is selected: otherwise
 * "Only this page is selected" would be untrue.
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

/** The unnarrowed list was read and is empty. */
function holdsNothing(total: number, ...unsettled: unknown[]): boolean {
  return total === 0 && !unsettled.some(Boolean);
}

export default function AssetListPage() {
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("equipment");
  const canPurge = useCanPurge();
  const [showImport, setShowImport] = useState(false);

  const list = useAssetListActions();
  const {
    search,
    searchSettling,
    listTab,
    selectedIds,
    selectedCount,
    allMatching,
    selectAllMatching,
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
    attentionFilter,
    checkedOut,
    hideRetired,
    locationFilter,
    categoryFilter,
    isLoading,
    error,
    items,
    equipmentArchived,
    hasSelection,
    total,
    bulkReturnMutation,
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

  const {
    isPhone,
    selecting,
    start: startSelecting,
    stop: stopSelecting,
  } = useAssetSelecting({ listTab, selectedCount, clearSelection });

  const hasListFilters = Boolean(
    statusFilter ||
    attentionFilter ||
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
    searchSettling,
    hasListFilters,
  );
  // The archive's bulk bar holds the one action that needs the purge right.
  const selectable =
    canWrite &&
    (listTab === "active"
      ? items.length > 0
      : canPurge && equipmentArchived.length > 0);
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
      <AssetListTop list={list} registerEmpty={registerEmpty} />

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
        <ActiveAssets
          list={list}
          canWrite={canWrite}
          isPhone={isPhone}
          selecting={selecting}
          hasListFilters={hasListFilters}
          registerEmpty={registerEmpty}
        />
      )}

      {listTab === "archived" && (
        <ArchivedAssets list={list} canWrite={canWrite} selecting={selecting} />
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
