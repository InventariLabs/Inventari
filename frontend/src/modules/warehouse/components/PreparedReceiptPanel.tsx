import { AlertTriangle, Check, Pencil, Send, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useTakeBackDocument } from "@/modules/warehouse/hooks/useDocumentApproval";
import { lineHasNoProduct } from "@/modules/warehouse/lib/preparedReceipt";
import type { WarehouseDocument } from "@/modules/warehouse/types";

interface PreparedReceiptPanelProps {
  doc: WarehouseDocument;
  /** Whether the receipt still waits for a person; nothing shows otherwise. */
  waits: boolean;
  /** Whether a person's approval only passes the draft on to an approver. */
  sendsForApproval: boolean;
  onApprove: () => void;
  onCorrect: () => void;
  onReject: () => void;
}

/** See `PreparedReceiptDecision`; the page renders this over any document. */
export function PreparedReceiptPanel({
  waits,
  ...decision
}: PreparedReceiptPanelProps) {
  return waits ? <PreparedReceiptDecision {...decision} /> : null;
}

/**
 * The decision a receipt waits for that somebody else read off the paper:
 * who prepared it, which lines still need a product, and one answer for the
 * whole document. A receipt already with an approver is decided in the
 * approval card below; here it can only be taken back to be corrected.
 */
function PreparedReceiptDecision({
  doc,
  sendsForApproval,
  onApprove,
  onCorrect,
  onReject,
}: Omit<PreparedReceiptPanelProps, "waits">) {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("warehouse");
  const takeBack = useTakeBackDocument();
  const isDraft = doc.status === "DRAFT";
  const unmatched = doc.lines.filter(lineHasNoProduct).length;

  // The mutation's own toast says why a take-back was refused.
  const correct = () =>
    isDraft
      ? onCorrect()
      : takeBack.mutate({ docId: doc.id }, { onSuccess: onCorrect });

  return (
    <Card
      data-testid="prepared-receipt"
      className="flex flex-col gap-4 p-4 sm:p-6"
    >
      <div className="space-y-1">
        <h2 className="text-sm md:text-base font-semibold text-on">
          {doc.created_by_name
            ? t("preparedReceipt.title", { name: doc.created_by_name })
            : t("preparedReceipt.titleUnnamed")}
        </h2>
        <p className="text-sm text-on-secondary">
          {isDraft
            ? t("preparedReceipt.checkIt")
            : t("preparedReceipt.withApprover")}
        </p>
      </div>
      {unmatched > 0 && (
        <p className="flex items-start gap-2 text-sm text-on-warning">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          {t("preparedReceipt.unmatched", { count: unmatched })}
        </p>
      )}
      {canWrite && (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {isDraft && (
            <Button
              variant="ghostDanger"
              className="sm:mr-auto"
              onClick={onReject}
            >
              <X size={16} />
              {t("preparedReceipt.reject")}
            </Button>
          )}
          <Button
            variant={isDraft && unmatched > 0 ? "default" : "outline"}
            disabled={takeBack.isPending}
            onClick={correct}
          >
            <Pencil size={16} />
            {t("preparedReceipt.correct")}
          </Button>
          {isDraft && (
            <Button
              variant={unmatched > 0 ? "outline" : "default"}
              disabled={unmatched > 0}
              onClick={onApprove}
            >
              {sendsForApproval ? <Send size={16} /> : <Check size={16} />}
              {sendsForApproval
                ? t("actions.sendForApproval")
                : t("preparedReceipt.approve")}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
