import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { extractApiErrorCode } from "@/lib/errors";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  DELETION_REASONS,
  reasonLabelKey,
} from "@/modules/inventory/constants/stockReasons";

interface DeleteReasonDialogProps {
  open: boolean;
  itemName: string;
  /** The one record asked about; left out when the dialog asks for a batch. */
  itemId?: string;
  /** Equipment is disposed of in the asset's words, not deleted as a product. */
  isEquipment?: boolean;
  /** Replaces the single-record title when the dialog asks for a batch. */
  title?: string;
  /** Replaces the single-record body when the dialog asks for a batch. */
  message?: string;
  /**
   * Returning a promise keeps the dialog open until the delete settles, and
   * keeps the reason and note as typed when it fails — see ConfirmDialog.
   */
  onConfirm: (reason: string, notes: string) => unknown;
  onCancel: () => void;
}

export function DeleteReasonDialog({
  open,
  itemName,
  itemId,
  isEquipment = false,
  title,
  message,
  onConfirm,
  onCancel,
}: DeleteReasonDialogProps) {
  const { t } = useTranslation(["items", "common"]);
  // No default: "Other" is never pre-selected, since it is the last entry on
  // the list and the only one that means nothing. A quick click must not file
  // the answer that cannot be counted.
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  // The refusal says to return the asset on its page; this leads there.
  const [checkedOut, setCheckedOut] = useState(false);

  const confirm = () => {
    const done = onConfirm(reason, notes);
    if (!(done instanceof Promise)) return done;
    return done.catch((error: unknown) => {
      setCheckedOut(extractApiErrorCode(error) === "EQUIPMENT_ASSIGNED");
      throw error;
    });
  };

  return (
    <ConfirmDialog
      open={open}
      title={
        title ??
        t(
          isEquipment
            ? "items:actions.confirmDispose"
            : "items:actions.confirmDelete",
        )
      }
      message={
        message ??
        t(
          isEquipment
            ? "items:messages.disposeGoesToArchive"
            : "items:messages.deleteGoesToArchive",
        )
      }
      confirmLabel={t(
        isEquipment ? "items:actions.dispose" : "items:actions.delete",
      )}
      cancelLabel={t("common:actions.cancel")}
      variant="danger"
      confirmDisabled={reason === ""}
      onConfirm={confirm}
      errorFallback={t(
        isEquipment
          ? "items:messages.disposeFailed"
          : "items:messages.deleteFailed",
      )}
      onCancel={onCancel}
    >
      <div className="space-y-3">
        {itemName && (
          <p className="text-sm text-on-secondary font-medium">{itemName}</p>
        )}
        <div>
          <NativeSelect
            label={t(
              isEquipment ? "items:disposalReason" : "items:deletionReason",
            )}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            data-testid="deletion-reason"
          >
            <option value="" disabled>
              {t("items:deletionReasonPlaceholder")}
            </option>
            {DELETION_REASONS.map((value) => (
              <option key={value} value={value}>
                {t(reasonLabelKey(value))}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Input
            label={t("items:deletionNotes")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t("items:deletionNotesPlaceholder")}
          />
        </div>
        {checkedOut && itemId && (
          <Link
            to={`/equipment/${itemId}`}
            className="inline-flex min-h-touch items-center text-sm font-medium text-on-primary underline md:min-h-6"
          >
            {t("items:actions.openAssetPage")}
          </Link>
        )}
      </div>
    </ConfirmDialog>
  );
}
