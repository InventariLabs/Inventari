import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { preparedReceiptDialog } from "@/modules/warehouse/lib/preparedReceipt";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Textarea } from "@/components/ui/Textarea";
import DocumentFormModal from "@/modules/warehouse/components/DocumentFormModal";
import { CorrectionFormModal } from "@/modules/warehouse/components/CorrectionFormModal";
import { ReturnFormModal } from "@/modules/warehouse/components/ReturnFormModal";
import WmsPickingView from "@/modules/warehouse/components/picking/WmsPickingView";
import { HomeShelvesAfterPosting } from "@/modules/warehouse/components/todo/ReceiptHomeShelves";
import WmsReceivingView from "@/modules/warehouse/components/receiving/WmsReceivingView";
import WmsLotExpiryDialog from "@/modules/warehouse/components/receiving/WmsLotExpiryDialog";
import LotDateQuestion from "@/modules/shared/components/LotDateQuestion";
import type { ReceiptExpiryPrompt } from "../hooks/useReceiptExpiryQuestion";
import { isPackedType } from "@/modules/warehouse/components/packing/DocumentPackingStep";
import { leavesWithCarrier } from "@/modules/warehouse/components/shipping/shipmentDraft";
import { PACKING_HASH } from "@/modules/warehouse/components/packing/packingHash";
import type { ShipmentCreate } from "@/modules/warehouse/api/shipments";
import type { ConfirmAction } from "@/modules/warehouse/hooks/useDocumentActions";
import type { WarehouseDocument } from "@/modules/warehouse/types";

/**
 * Asked when a completion stops on a record kept in another unit than the card
 * its door adopts.
 */
export interface UnitMismatchPrompt {
  product: string;
  templateUnit: string;
  chosenUnit: string;
}

interface DocumentDetailModalsProps {
  doc: WarehouseDocument;
  editOpen: boolean;
  onEditClose: () => void;
  correctionOpen: boolean;
  onCorrectionClose: () => void;
  returnOpen: boolean;
  onReturnClose: () => void;
  pickingOpen: boolean;
  onPickingClose: (completed?: boolean, shipment?: ShipmentCreate) => void;
  onPickingRequestApproval?: () => void | Promise<void>;
  receivingOpen: boolean;
  onReceivingClose: (completed?: boolean) => void;
  onReceivingRequestApproval?: () => void | Promise<void>;
  confirmAction: ConfirmAction;
  confirmTitle: string;
  /** The one-step action only sends the document to the approval queue. */
  postNowSendsForApproval?: boolean;
  confirmMessage: string;
  confirmVariant: "danger" | "default";
  /** Answers a promise when the dialog is to wait for it and show its refusal. */
  onConfirmAction: (reason?: string) => unknown;
  onConfirmCancel: () => void;
  onCompleteDocument?: (id: string) => void;
  unitMismatch?: UnitMismatchPrompt | null;
  onUnitMismatchConfirm?: () => unknown;
  onUnitMismatchClose?: () => void;
  /**
   * The receipt line whose lot a completion or one-step posting waits on: its
   * lot and expiry, or which of two dates is right. One line at a time.
   */
  receiptExpiry?: ReceiptExpiryPrompt | null;
}

function ReceiptLotQuestion({ ask }: { ask: ReceiptExpiryPrompt }) {
  const { lineId, product, conflict } = ask.prompt;
  // The page is behind either question, not another sheet: at the nested layer
  // the date popover would open underneath it.
  if (conflict) {
    return (
      <LotDateQuestion
        key={lineId}
        product={product}
        {...conflict}
        zIndex="modal"
        isLoading={ask.isLoading}
        serverError={ask.serverError}
        onChoose={ask.onChoose}
        onCancel={ask.onClose}
      />
    );
  }
  return (
    <WmsLotExpiryDialog
      // One instance per line: the sheet keeps what was typed, and the next
      // line is another pack, not an answer to reuse.
      key={lineId}
      productName={product}
      isLoading={ask.isLoading}
      serverError={ask.serverError}
      zIndex="modal"
      onConfirm={ask.onConfirm}
      onCancel={ask.onClose}
    />
  );
}

/** An action without words of its own takes the dialog's defaults. */
function dialogWords(
  action: ConfirmAction,
  doc: WarehouseDocument,
  sendsForApproval: boolean,
  asked: { title: string; message: string },
  t: (key: string) => string,
): { title: string; message: string; confirm?: string; keep?: string } {
  const prepared = preparedReceiptDialog(action, doc, sendsForApproval, t);
  if (prepared) return prepared;
  if (action === "cancel") {
    return {
      ...asked,
      confirm: t("confirmDialog.cancelConfirm"),
      keep: t("confirmDialog.cancelKeep"),
    };
  }
  if (action === "delete") {
    return {
      ...asked,
      confirm: t("confirmDialog.deleteConfirm"),
      keep: t("confirmDialog.deleteKeep"),
    };
  }
  if (action === "undo") {
    return {
      ...asked,
      confirm: t("confirmDialog.undoConfirm"),
      keep: t("confirmDialog.undoKeep"),
    };
  }
  if (action === "applyCorrection") {
    return {
      ...asked,
      confirm: t("confirmDialog.applyCorrectionConfirm"),
      keep: t("confirmDialog.applyCorrectionKeep"),
    };
  }
  if (action !== "postNow") return asked;
  const keep = t("confirmDialog.postNowKeep");
  if (sendsForApproval) {
    return {
      ...asked,
      confirm: t("confirmDialog.postNowApprovalConfirm"),
      keep,
    };
  }
  // A write-off is not "posting a document": the question names the act.
  return doc.type === "SCRAP"
    ? {
        ...asked,
        title: t("confirmDialog.postNowScrapTitle"),
        confirm: t("actions.postNowScrap"),
        keep,
      }
    : { ...asked, confirm: t("confirmDialog.postNowConfirm"), keep };
}

export default function DocumentDetailModals({
  doc,
  editOpen,
  onEditClose,
  correctionOpen,
  onCorrectionClose,
  returnOpen,
  onReturnClose,
  pickingOpen,
  onPickingClose,
  onPickingRequestApproval,
  receivingOpen,
  onReceivingClose,
  onReceivingRequestApproval,
  confirmAction,
  confirmTitle,
  postNowSendsForApproval,
  confirmMessage,
  confirmVariant,
  onConfirmAction,
  onConfirmCancel,
  unitMismatch,
  onUnitMismatchConfirm,
  onUnitMismatchClose,
  receiptExpiry,
}: DocumentDetailModalsProps) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const [cancelReason, setCancelReason] = useState("");
  useEffect(() => {
    if (confirmAction !== "cancel") setCancelReason("");
  }, [confirmAction]);
  const words = dialogWords(
    confirmAction,
    doc,
    !!postNowSendsForApproval,
    { title: confirmTitle, message: confirmMessage },
    t,
  );
  return (
    <>
      <HomeShelvesAfterPosting
        documentId={doc.id}
        type={doc.type}
        status={doc.status}
      />

      {editOpen && <DocumentFormModal document={doc} onClose={onEditClose} />}

      {correctionOpen && (
        <CorrectionFormModal document={doc} onClose={onCorrectionClose} />
      )}

      {returnOpen && <ReturnFormModal document={doc} onClose={onReturnClose} />}

      {pickingOpen && (
        <WmsPickingView
          documentId={doc.id}
          onClose={(completed, shipment) => onPickingClose(completed, shipment)}
          onRequestApproval={onPickingRequestApproval}
          withoutCarrier={!leavesWithCarrier(doc.type)}
          onPack={
            isPackedType(doc.type)
              ? (shipment) => {
                  // Closed without completing: the Pack step comes first, and
                  // takes the carrier already typed.
                  onPickingClose(false);
                  navigate(PACKING_HASH, {
                    replace: true,
                    state: { shipment },
                  });
                }
              : undefined
          }
        />
      )}

      {receivingOpen && (
        <WmsReceivingView
          documentId={doc.id}
          documentStatus={doc.status}
          onClose={(completed) => onReceivingClose(completed)}
          onRequestApproval={onReceivingRequestApproval}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          open={!!confirmAction}
          title={words.title}
          message={words.message}
          variant={confirmVariant}
          // Cancel and delete name both buttons: "Cancel" beside "Cancel
          // document" would read as opposites.
          confirmLabel={words.confirm}
          cancelLabel={words.keep}
          errorFallback={
            confirmAction === "cancel" ? t("errors.cancelFailed") : undefined
          }
          onConfirm={() =>
            confirmAction === "cancel"
              ? onConfirmAction(cancelReason.trim() || undefined)
              : onConfirmAction()
          }
          onCancel={() => {
            setCancelReason("");
            onConfirmCancel();
          }}
        >
          {confirmAction === "cancel" && (
            <Textarea
              label={t("confirmDialog.cancelReason")}
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              placeholder={t("confirmDialog.cancelReasonPlaceholder")}
              maxLength={500}
              rows={2}
            />
          )}
        </ConfirmDialog>
      )}

      {receiptExpiry && <ReceiptLotQuestion ask={receiptExpiry} />}

      {unitMismatch && onUnitMismatchConfirm && onUnitMismatchClose && (
        <ConfirmDialog
          open
          title={t("unitMismatch.title")}
          message={t("unitMismatch.message", {
            product: unitMismatch.product,
            templateUnit: unitMismatch.templateUnit,
            chosenUnit: unitMismatch.chosenUnit,
          })}
          confirmLabel={t("unitMismatch.confirm")}
          cancelLabel={t("unitMismatch.cancel")}
          onConfirm={onUnitMismatchConfirm}
          errorFallback={t("errors.completeFailed")}
          onCancel={onUnitMismatchClose}
        />
      )}
    </>
  );
}
