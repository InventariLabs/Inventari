import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import {
  ApprovalDecisionButtons,
  TERMINAL_STATUSES,
} from "./ApprovalDecisionButtons";
import { ApprovalDeadEndNotice } from "./ApprovalDeadEndNotice";
import {
  useCanDecideApprovals,
  useHasApprovalAction,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { formatDate, formatTime } from "@/utils/formatters";

function isTerminalApproval(status: ApprovalRequest["status"]): boolean {
  return TERMINAL_STATUSES.has(status);
}

/** The decision row this request was resolved by, if it recorded one. */
function findDecision(
  request: ApprovalRequest,
): ApprovalRequest["decisions"][number] | null {
  // Decisions arrive in stage order, so take the last matching one; a withdrawn
  // request records none, so fall back to the last stage that decided.
  const reversed = [...request.decisions].reverse();
  const decided =
    reversed.find((d) => d.status === request.status) ??
    reversed.find(
      (d) =>
        (d.status === "APPROVED" || d.status === "REJECTED") && d.decided_at,
    );
  return decided && decided.decided_at ? decided : null;
}

/** Post-decision summary — replaces the buttons in the exact same spot. */
function DecisionInfo({
  decided,
}: {
  decided: NonNullable<ReturnType<typeof findDecision>>;
}) {
  const { t } = useTranslation("approvals");

  const dateLabel = formatDate(decided.decided_at as string);
  const timeLabel = formatTime(decided.decided_at as string);

  return (
    <div className="rounded-md bg-surface-inset/60 px-3 py-2 text-xs text-on-secondary">
      <div className="font-medium text-on">
        {decided.status === "APPROVED"
          ? t("dashboard.decision.approvedBy")
          : decided.status === "REJECTED"
            ? t("dashboard.decision.rejectedBy")
            : t("dashboard.decision.decidedBy")}
        {decided.approver_name ? ` ${decided.approver_name}` : ""}
      </div>
      <div className="text-on-muted">
        {dateLabel} {timeLabel}
      </div>
    </div>
  );
}

interface ApprovalDecisionPanelProps {
  approval: ApprovalRequest;
  /** Overrides routing through the document-specific endpoints. */
  onApprove?: (approval: ApprovalRequest, notes?: string) => Promise<void>;
  onReject?: (approval: ApprovalRequest, notes: string) => Promise<void>;
  className?: string;
}

/**
 * The one decision block, "Your Action" while open and "Decision" after, for
 * /approvals, /warehouse/approvals and the document page.
 */
export function ApprovalDecisionPanel({
  approval,
  onApprove,
  onReject,
  className,
}: ApprovalDecisionPanelProps) {
  const { t } = useTranslation("approvals");
  const terminal = isTerminalApproval(approval.status);
  // "Your Action" only when the reader has one.
  const hasAction = useHasApprovalAction(approval);
  const decided = terminal ? findDecision(approval) : null;
  const canDecideGrant = useCanDecideApprovals();

  // Names why the reader cannot act: no grant, or the stage waits on someone
  // else.
  const awaitingMessage = !canDecideGrant
    ? t("request.noPermissionToDecide")
    : t("request.awaitingApprover");

  // A withdrawn request records no decision; the card's badge states the outcome.
  if (terminal && !decided) {
    return null;
  }

  const heading = terminal
    ? t("dashboard.section.decision")
    : hasAction
      ? t("dashboard.section.yourAction")
      : t("dashboard.section.awaitingDecision");

  return (
    /* One row from `sm`, stacked below for thumbs. */
    <div className={cn("flex flex-col gap-2", className)}>
      {/* About the request, not about who may act, so above the row. */}
      <ApprovalDeadEndNotice subject={approval} request={approval} />
      {/* Heading beside its buttons; at opposite ends they read as
      unrelated. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:gap-4">
        <p className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
          {heading}
        </p>
        {decided ? (
          <DecisionInfo decided={decided} />
        ) : hasAction ? (
          <ApprovalDecisionButtons
            approval={approval}
            fullWidth
            onApprove={onApprove}
            onReject={onReject}
          />
        ) : (
          <p className="text-xs text-on-muted">{awaitingMessage}</p>
        )}
      </div>
    </div>
  );
}
