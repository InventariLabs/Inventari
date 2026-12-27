import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCheck, XCircle, Ban } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { extractApiError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { ApproveConfirmDialog } from "./ApproveConfirmDialog";
import {
  useApproveStage,
  useCancelRequest,
  useRejectRequest,
} from "@/modules/approvals/hooks/useApprovalRequests";
import {
  canWithdrawApproval,
  useCanDecideOnApproval,
} from "@/modules/approvals/hooks/useApprovalPermissions";

/** Statuses no decision can be taken on any more. */
export const TERMINAL_STATUSES = new Set(["APPROVED", "REJECTED", "CANCELLED"]);

interface ApprovalDecisionButtonsProps {
  approval: ApprovalRequest;
  /**
   * Replaces the generic approve; documents use
   * ``/approvals/documents/{id}/approve``, which also confirms the document.
   */
  onApprove?: (approval: ApprovalRequest, notes?: string) => Promise<void>;
  /**
   * Replaces the generic reject; documents use
   * ``/approvals/documents/{id}/reject``, which also returns the document to DRAFT
   * and notifies the requester, or it stays stuck in PENDING_APPROVAL.
   */
  onReject?: (approval: ApprovalRequest, notes: string) => Promise<void>;
  fullWidth?: boolean;
}

export function ApprovalDecisionButtons({
  approval,
  onApprove,
  onReject,
  fullWidth,
}: ApprovalDecisionButtonsProps) {
  const { t } = useTranslation("approvals");
  const currentUserId = useAuthStore((state) => state.user?.id);
  // Names which request a press decides when several share the screen.
  const subject = approval.target_summary?.number;
  const [rejectNotes, setRejectNotes] = useState("");
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [showApproveConfirm, setShowApproveConfirm] = useState(false);
  const [isOverrideApproving, setIsOverrideApproving] = useState(false);
  const [isOverrideRejecting, setIsOverrideRejecting] = useState(false);
  const [showReasonError, setShowReasonError] = useState(false);

  const approveStage = useApproveStage();
  const rejectRequest = useRejectRequest();
  const cancelRequest = useCancelRequest();

  const canDecide = useCanDecideOnApproval(approval);
  const canCancel = canWithdrawApproval(approval, currentUserId);

  // The confirm dialog awaits this, so a refusal keeps it open with reason and
  // note.
  const handleApprove = async (notes?: string) => {
    try {
      if (onApprove) {
        setIsOverrideApproving(true);
        await onApprove(approval, notes);
      } else {
        await approveStage.mutateAsync({ id: approval.id, notes });
      }
    } finally {
      setIsOverrideApproving(false);
    }
    setShowApproveConfirm(false);
    toast.success(t("request.approvedMessage"));
  };

  const handleReject = async () => {
    // Required in the UI only; the backend keeps it optional.
    if (!rejectNotes.trim()) {
      setShowReasonError(true);
      return;
    }
    try {
      if (onReject) {
        setIsOverrideRejecting(true);
        await onReject(approval, rejectNotes.trim());
      } else {
        await rejectRequest.mutateAsync({
          id: approval.id,
          notes: rejectNotes.trim(),
        });
      }
      toast.success(t("request.rejectedMessage"));
      setShowRejectInput(false);
      setRejectNotes("");
      setShowReasonError(false);
    } catch (err) {
      toast.error(extractApiError(err, t("request.rejectFailed")));
    } finally {
      setIsOverrideRejecting(false);
    }
  };

  // "Withdraw", not "Cancel", which beside it would read as cancelling the
  // cancelling.
  const handleWithdraw = async () => {
    try {
      await cancelRequest.mutateAsync({ id: approval.id });
      toast.success(t("request.withdrawnMessage"));
    } catch (err) {
      toast.error(extractApiError(err, t("request.withdrawFailed")));
    }
  };

  // Below `sm` the three actions don't fit one row, so they stack full width;
  // from `sm` each is as wide as its label.
  const widthClass = fullWidth ? "w-full sm:w-auto" : "";
  // The row aligns to the end; buttons keep centred labels for the phone layout.
  const actionClass = cn(widthClass, "whitespace-nowrap");

  // Checked here too: the detail page renders these buttons without
  // ApprovalDecisionPanel.
  const isTerminal = TERMINAL_STATUSES.has(approval.status);

  // No empty action row; surrounding screens ask the same to label their heading.
  if (isTerminal || (!canDecide && !canCancel)) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      {/* End of the panel's row, or under the status line on a record. A
      rejection form replaces the row, so Approve cannot read as a third
      step. */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          fullWidth && "justify-end",
          showRejectInput && "hidden",
        )}
      >
        {canDecide && !showRejectInput && (
          <Button
            size="sm"
            variant="primary"
            leftIcon={<CheckCheck size={16} />}
            onClick={() => setShowApproveConfirm(true)}
            isLoading={approveStage.isPending || isOverrideApproving}
            className={actionClass}
            aria-label={
              subject ? t("request.approveNamed", { name: subject }) : undefined
            }
          >
            {t("request.approve")}
          </Button>
        )}
        {canDecide && !showRejectInput && (
          <Button
            size="sm"
            variant="ghostDanger"
            leftIcon={<XCircle size={16} />}
            onClick={() => setShowRejectInput(true)}
            className={actionClass}
            aria-label={
              subject ? t("request.rejectNamed", { name: subject }) : undefined
            }
          >
            {t("request.reject")}
          </Button>
        )}
        {!showRejectInput && canCancel && (
          <>
            {canDecide && (
              /* Horizontal across the fullWidth stack, where a vertical rule would
              be zero-width; vertical beside a row. */
              <span
                aria-hidden="true"
                className={cn(
                  "bg-border shrink-0",
                  fullWidth
                    ? "my-1 h-px w-full sm:my-0 sm:mx-1 sm:h-5 sm:w-px"
                    : "mx-1 h-5 w-px",
                )}
              />
            )}
            <Button
              size="sm"
              variant="ghost"
              leftIcon={<Ban size={16} />}
              onClick={handleWithdraw}
              disabled={cancelRequest.isPending}
              className={actionClass}
            >
              {t("request.withdrawRequest")}
            </Button>
          </>
        )}
      </div>
      {showRejectInput && (
        <div className="flex flex-col gap-1">
          {/* Top-aligned, buttons boxed at field height, so a refusal message
          grows only the field. The field has a width from `sm` to stay on
          the buttons' row; on a phone they wrap. */}
          <div
            className={cn(
              "flex flex-wrap items-start gap-2",
              fullWidth && "justify-end",
            )}
          >
            {/* `error` gives the red border, role="alert" message and
            aria-describedby, as on other forms. */}
            <Input
              label={t("request.rejectionReason")}
              value={rejectNotes}
              onChange={(e) => {
                setRejectNotes(e.target.value);
                if (showReasonError) setShowReasonError(false);
              }}
              error={
                showReasonError
                  ? t("request.rejectionReasonRequired")
                  : undefined
              }
              wrapperClassName="w-auto min-w-0 flex-1 basis-48 sm:w-64"
            />
            <div className="flex h-control items-center gap-2 sm:mt-[1.375rem] md:h-10">
              {/* ui-pattern: filled-destructive — this row is the confirmation step
              itself, so rejecting is what it is for */}
              <Button
                size="sm"
                variant="danger"
                onClick={handleReject}
                isLoading={rejectRequest.isPending || isOverrideRejecting}
              >
                {t("request.confirmReject")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowRejectInput(false);
                  setRejectNotes("");
                  setShowReasonError(false);
                }}
              >
                {t("request.cancel")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Approving is final (for a document it confirms execution), so it
      asks; withdrawing changes nothing on the document. */}
      <ApproveConfirmDialog
        open={showApproveConfirm}
        approval={approval}
        onConfirm={handleApprove}
        onCancel={() => setShowApproveConfirm(false)}
      />
    </div>
  );
}
