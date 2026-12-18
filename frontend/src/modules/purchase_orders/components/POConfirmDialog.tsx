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
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The question before confirming an order.
 *
 * An order that needs an approval and has no workflow to wait on is refused
 * by the server, so this question offers only what can be done: the reader
 * who may add the workflow gets the way to its form, and everybody else gets
 * Close, the sentence naming whom to ask.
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
      onConfirm={refused ? () => navigate(NEW_PO_WORKFLOW_PATH) : onConfirm}
      onCancel={onCancel}
    />
  );
}
