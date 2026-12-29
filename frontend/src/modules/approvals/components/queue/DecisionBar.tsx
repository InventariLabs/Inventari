import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban, CheckCheck, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import { ActionBar, PHONE_QUERY, useMediaQuery } from "@/module-sdk";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { ApproveConfirmDialog } from "@/modules/approvals/components/ApproveConfirmDialog";
import {
  useApprovalDecision,
  type DecisionOverrides,
} from "@/modules/approvals/hooks/useApprovalDecision";
import { useCanDecideApprovals } from "@/modules/approvals/hooks/useApprovalPermissions";
import { useApproveStage } from "@/modules/approvals/hooks/useApprovalRequests";

interface DecisionBarProps extends DecisionOverrides {
  approval: ApprovalRequest;
  onDecided: () => void;
  className?: string;
}

/**
 * The note and the decision under an open request. A phone takes the buttons
 * into its bottom bar and asks for the reason only once a rejection is meant.
 */
export function DecisionBar({
  approval,
  onApprove,
  onReject,
  onDecided,
  className,
}: DecisionBarProps) {
  const { t } = useTranslation("approvals");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const hasGrant = useCanDecideApprovals();
  const [note, setNote] = useState("");
  const [reasonAsked, setReasonAsked] = useState(false);
  const [missingReason, setMissingReason] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const approveStage = useApproveStage();
  const {
    canDecide,
    canWithdraw,
    reject,
    withdraw,
    isRejecting,
    isWithdrawing,
  } = useApprovalDecision(approval, { onReject });
  const reasonField = useRef<HTMLInputElement>(null);
  // The field a phone has just been asked to fill takes the keyboard.
  useEffect(() => {
    if (isPhone && reasonAsked) reasonField.current?.focus();
  }, [isPhone, reasonAsked]);

  // The confirm dialog awaits this, so a refusal keeps it open with its reason.
  const handleApprove = async (notes?: string) => {
    if (onApprove) await onApprove(approval, notes);
    else await approveStage.mutateAsync({ id: approval.id, notes });
    toast.success(t("request.approvedMessage"));
    setConfirming(false);
    onDecided();
  };

  const handleReject = async () => {
    // Required in the UI only; the backend keeps it optional.
    if (!note.trim()) {
      setMissingReason(reasonAsked || !isPhone);
      setReasonAsked(true);
      return;
    }
    if (await reject(note.trim())) onDecided();
  };

  const handleWithdraw = async () => {
    if (await withdraw()) onDecided();
  };

  const field = (label: string, placeholder?: string) => (
    <Input
      aria-label={label}
      placeholder={placeholder ?? label}
      value={note}
      ref={reasonField}
      onChange={(event) => {
        setNote(event.target.value);
        setMissingReason(false);
      }}
      error={missingReason ? t("request.rejectionReasonRequired") : undefined}
    />
  );

  const withdrawButton = canWithdraw && (
    <Button
      type="button"
      variant="ghost"
      leftIcon={<Ban size={16} />}
      onClick={() => void handleWithdraw()}
      disabled={isWithdrawing}
    >
      {t("request.withdrawRequest")}
    </Button>
  );
  const waiting = !canDecide && (
    <p className="text-sm text-on-muted">
      {hasGrant
        ? t("request.awaitingApprover")
        : t("request.noPermissionToDecide")}
    </p>
  );
  const dialog = (
    <ApproveConfirmDialog
      open={confirming}
      approval={approval}
      initialNote={note}
      onConfirm={handleApprove}
      onCancel={() => setConfirming(false)}
    />
  );

  if (isPhone) {
    return (
      <>
        <div className={cn("flex flex-col items-center gap-2", className)}>
          {waiting}
          {withdrawButton}
        </div>
        {canDecide && (
          <ActionBar
            label={t("dashboard.section.yourAction")}
            second={{
              id: "reject",
              label: t(
                reasonAsked ? "request.confirmReject" : "request.reject",
              ),
              onClick: () => void handleReject(),
              isLoading: isRejecting,
            }}
            next={{
              id: "approve",
              label: t("request.approve"),
              onClick: () => setConfirming(true),
            }}
          >
            {reasonAsked && field(t("request.rejectionReason"))}
          </ActionBar>
        )}
        {dialog}
      </>
    );
  }

  return (
    <div
      className={cn("flex flex-wrap items-start gap-3 p-4 md:px-6", className)}
    >
      {canDecide && (
        <div className="min-w-72 max-w-md flex-1">
          {field(t("queue.note.label"), t("queue.note.placeholder"))}
        </div>
      )}
      {waiting}
      <div className="ml-auto flex flex-wrap items-center gap-3">
        {withdrawButton}
        {canDecide && (
          <>
            {canWithdraw && (
              <span aria-hidden="true" className="h-5 w-px bg-border" />
            )}
            <Button
              type="button"
              variant="ghostDanger"
              leftIcon={<XCircle size={16} />}
              onClick={() => void handleReject()}
              isLoading={isRejecting}
            >
              {t("request.reject")}
            </Button>
            <Button
              type="button"
              variant="primary"
              leftIcon={<CheckCheck size={16} />}
              onClick={() => setConfirming(true)}
              className="min-w-40"
            >
              {t("request.approve")}
            </Button>
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}
