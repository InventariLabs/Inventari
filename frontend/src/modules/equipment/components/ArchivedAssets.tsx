import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { Pagination } from "@/module-sdk";
import { ArchivedAssetList } from "@/modules/equipment/components/ArchivedAssetList";
import { ArchivedEmptyState } from "@/modules/equipment/components/ArchivedEmptyState";
import { PurgeOffHint } from "@/modules/shared/components/PurgeOffHint";
import type { useAssetListActions } from "@/modules/equipment/hooks/useAssetListActions";

interface ArchivedAssetsProps {
  list: ReturnType<typeof useAssetListActions>;
  canWrite: boolean;
  /** A phone's rows show their checkboxes. */
  selecting: boolean;
}

/** The register's archive tab: what can be restored or removed for good. */
export function ArchivedAssets({
  list,
  canWrite,
  selecting,
}: ArchivedAssetsProps) {
  const {
    search,
    selectedIds,
    toggleSelect,
    setRestoreTarget,
    setPurgeTarget,
    archivedLoading,
    archiveError,
    refetchArchived,
    equipmentArchived,
    archivedPagination,
    bulkPurgeMutation,
    restoreMutation,
  } = list;

  return (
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
  );
}
