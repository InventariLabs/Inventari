import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

interface AssetConfirmDialogsProps {
  selectedCount: number;
  showBulkRetireConfirm: boolean;
  showBulkArchiveConfirm: boolean;
  showBulkPurgeConfirm: boolean;
  /** The archived asset a pending restore or permanent delete is about. */
  targets: { restore: string | null; purge: string | null };
  /** The archive the targets come from, so each dialog names its asset. */
  archived?: { id: string; name: string }[];
  // `unknown`, not `void`: each of these returns the promise the dialog awaits
  // before deciding whether to close (see ConfirmDialog's `onConfirm`).
  onBulkRetire: () => unknown;
  onBulkArchive: () => unknown;
  onBulkPurge: () => unknown;
  onRestore: (id: string) => unknown;
  onSinglePurge: (id: string) => unknown;
  onCancelBulkRetire: () => void;
  onCancelBulkArchive: () => void;
  onCancelBulkPurge: () => void;
  onCancelRestore: () => void;
  onCancelPurge: () => void;
  isRestorePending?: boolean;
}

export function AssetConfirmDialogs({
  selectedCount,
  showBulkRetireConfirm,
  showBulkArchiveConfirm,
  showBulkPurgeConfirm,
  targets,
  archived = [],
  onBulkRetire,
  onBulkArchive,
  onBulkPurge,
  onRestore,
  onSinglePurge,
  onCancelBulkRetire,
  onCancelBulkArchive,
  onCancelBulkPurge,
  onCancelRestore,
  onCancelPurge,
}: AssetConfirmDialogsProps) {
  const { t } = useTranslation("equipment");
  const restoreName = archived.find((a) => a.id === targets.restore)?.name;
  const purgeName = archived.find((a) => a.id === targets.purge)?.name;

  return (
    <>
      <ConfirmDialog
        open={showBulkRetireConfirm}
        title={t("list.confirm_bulk_retire", { count: selectedCount })}
        message={t("list.confirm_bulk_retire_msg", { count: selectedCount })}
        confirmLabel={t("actions.bulk_retire")}
        cancelLabel={t("common:actions.cancel", "Cancel")}
        variant="default"
        onConfirm={onBulkRetire}
        onCancel={onCancelBulkRetire}
      />

      <ConfirmDialog
        open={showBulkArchiveConfirm}
        title={t("list.confirm_bulk_archive", { count: selectedCount })}
        message={t("list.confirm_bulk_archive_msg", { count: selectedCount })}
        confirmLabel={t("actions.bulk_archive", "Archive")}
        cancelLabel={t("common:actions.cancel", "Cancel")}
        variant="warning"
        onConfirm={onBulkArchive}
        onCancel={onCancelBulkArchive}
      />

      <ConfirmDialog
        open={showBulkPurgeConfirm}
        title={t("list.confirm_bulk_purge", { count: selectedCount })}
        message={t("list.confirm_bulk_purge_msg")}
        confirmLabel={t("actions.bulk_purge")}
        cancelLabel={t("common:actions.cancel", "Cancel")}
        variant="danger"
        errorFallback={t("list.purge_failed")}
        onConfirm={onBulkPurge}
        onCancel={onCancelBulkPurge}
      />

      <ConfirmDialog
        open={targets.restore !== null}
        title={
          restoreName
            ? t("detail.confirm_restore_named", { name: restoreName })
            : t("detail.confirm_restore")
        }
        message={t("detail.confirm_restore_msg")}
        confirmLabel={t("actions.restore")}
        cancelLabel={t("common:actions.cancel", "Cancel")}
        variant="default"
        onConfirm={() => targets.restore && onRestore(targets.restore)}
        onCancel={onCancelRestore}
      />

      <ConfirmDialog
        open={targets.purge !== null}
        title={
          purgeName
            ? t("detail.confirm_purge_named", { name: purgeName })
            : t("detail.confirm_purge")
        }
        message={t("detail.confirm_purge_msg")}
        confirmLabel={t("actions.purge")}
        cancelLabel={t("common:actions.cancel", "Cancel")}
        variant="danger"
        errorFallback={t("list.purge_failed")}
        onConfirm={() => targets.purge && onSinglePurge(targets.purge)}
        onCancel={onCancelPurge}
      />
    </>
  );
}
