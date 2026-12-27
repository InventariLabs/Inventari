import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useHasPermission } from "@/module-sdk";
import { NEW_PO_WORKFLOW_PATH } from "../lib/approvalWorkflow";
import { usePOConfirmOffer } from "../hooks/usePOConfirmOffer";
import type { PurchaseOrder } from "../types/purchase-orders";

interface POConfirmDialogProps {
  /** The order being confirmed; none while the list's row is still loading. */
  po: PurchaseOrder | null;
  open: boolean;
  /** A returned promise that rejects keeps the question open with the reason. */
  onConfirm: () => unknown;
  onCancel: () => void;
}

/**
 * The question before confirming. When the server would refuse (approval needed,
 * no workflow), a reader who may add one gets the way to its form, others only
 * Close and whom to ask.
 */
export function POConfirmDialog({
  po,
  open,
  onConfirm,
  onCancel,
}: POConfirmDialogProps) {
  const { t } = useTranslation(["purchase_orders", "common"]);
  const navigate = useNavigate();
  const canConfigure = useHasPermission("approvals:configure");
  const { message, refused } = usePOConfirmOffer(po);

  return (
    <ConfirmDialog
      open={open && po !== null}
      title={t("confirmOrder", { number: po?.number })}
      message={message}
      confirmLabel={
        refused ? t("settings.workflowMissing.action") : t("confirm")
      }
      cancelLabel={
        refused ? t("common:actions.close") : t("common:form.cancel")
      }
      hideConfirm={refused && !canConfigure}
      errorFallback={t("confirmFailed")}
      onConfirm={
        // In braces: `navigate` returns a promise, and the dialog must close on this
        // click.
        refused
          ? () => {
              void navigate(NEW_PO_WORKFLOW_PATH);
            }
          : onConfirm
      }
      onCancel={onCancel}
    />
  );
}
