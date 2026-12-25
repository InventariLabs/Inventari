import type { ConfirmAction } from "@/modules/warehouse/hooks/useDocumentActions";
import { RECEIPT_DOCUMENT_TYPES } from "@/modules/warehouse/types";
import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/** A receipt an assistant wrote down that no person has decided on yet. */
export function awaitsAPerson(
  doc: Pick<WarehouseDocument, "type" | "status" | "created_by_assistant">,
): boolean {
  return (
    doc.created_by_assistant &&
    RECEIPT_DOCUMENT_TYPES.has(doc.type) &&
    (doc.status === "DRAFT" || doc.status === "PENDING_APPROVAL")
  );
}

/** A line naming no product: the server refuses to approve it as it is. */
export function lineHasNoProduct(
  line: Pick<DocumentLine, "product_template_id" | "item_id">,
): boolean {
  return !line.product_template_id && !line.item_id;
}

/** The words of the approve and reject questions over a prepared receipt. */
export interface PreparedReceiptDialog {
  title: string;
  message: string;
  confirm: string;
  keep: string;
}

/**
 * The dialog of a decision taken on a prepared receipt, or null where the
 * document's ordinary one speaks. A press that only sends the draft on to
 * somebody else is not an approval, so it keeps the ordinary words.
 */
export function preparedReceiptDialog(
  action: ConfirmAction,
  doc: WarehouseDocument,
  sendsForApproval: boolean,
  t: (key: string) => string,
): PreparedReceiptDialog | null {
  if (!awaitsAPerson(doc) || doc.status !== "DRAFT") return null;
  if (action === "cancel") {
    return {
      title: t("warehouse:preparedReceipt.rejectTitle"),
      message: t("warehouse:preparedReceipt.rejectMessage"),
      confirm: t("warehouse:preparedReceipt.reject"),
      keep: t("warehouse:preparedReceipt.keep"),
    };
  }
  if (action === "confirm" && !sendsForApproval) {
    return {
      title: t("warehouse:preparedReceipt.approveTitle"),
      message: t("warehouse:preparedReceipt.approveMessage"),
      confirm: t("warehouse:preparedReceipt.approve"),
      keep: t("warehouse:preparedReceipt.keep"),
    };
  }
  return null;
}
