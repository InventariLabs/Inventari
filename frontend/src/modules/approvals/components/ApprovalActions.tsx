import { useState } from "react";
import { AUTO_PASSED_NOTE_PREFIX } from "./ApprovalStageStepper";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCheck, Send, Clock, Users } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { extractApiError } from "@/lib/errors";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ApprovalBadge } from "./ApprovalBadge";
import { ApprovalDeadEndNotice } from "./ApprovalDeadEndNotice";
import { ApprovalDecisionButtons } from "./ApprovalDecisionButtons";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { useRequestApproval } from "@/modules/approvals/hooks/useApprovalRequests";
import {
  useCanConfigureWorkflows,
  useHasApprovalAction,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import { useIsWorkflowConfigured } from "@/modules/approvals/hooks/useApprovalWorkflows";
import { useOrgMembers } from "@/modules/approvals/hooks/useOrgMembers";
import { useAuthStore } from "@/store/authStore";
import { formatDate } from "@/utils/helpers";
import { stageName } from "@/modules/approvals/workflowStages";

interface ResolvedRequestProps {
  status: string;
  /** Why it came back — the rejection reason, or when it was withdrawn. */
  note?: string | null;
  /** A `RequestAffordance`: renders the button, the missing-workflow notice or nothing. */
  request?: React.ReactNode;
}

/**
 * Rejected and withdrawn leave the target where it is, so both show what
 * happened and offer to request again.
 */
function ResolvedRequest({ status, note, request }: ResolvedRequestProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <ApprovalBadge status={status} />
        {request}
      </div>
      {note && <p className="text-xs text-on-muted">{note}</p>}
    </div>
  );
}

/**
 * With no workflow configured, says so before the click instead of letting the
 * engine refuse, and links configurers to the settings.
 */
function MissingWorkflowNotice() {
  const { t } = useTranslation("approvals");
  const canConfigure = useCanConfigureWorkflows();
  return (
    <div
      role="note"
      className="flex items-start gap-2 rounded-md bg-amber-100 px-3 py-2 text-xs text-on-warning"
    >
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <div className="flex flex-col gap-1">
        {/* No target label: title case mid-sentence reads wrong, and the card
        is already on the record. */}
        <p>{t("request.noWorkflow")}</p>
        {canConfigure && (
          <Link
            to="/approvals/workflows"
            className="font-medium underline hover:no-underline"
          >
            {t("request.configureWorkflow")}
          </Link>
        )}
      </div>
    </div>
  );
}

interface ApprovalActionsProps {
  targetType: string;
  targetId: string;
  approval: ApprovalRequest | null | undefined;
  /**
   * What requesting does to the target's state; named, the button confirms with it
   * first (a request can reopen an approved document). Unnamed: it only asks.
   */
  requestConsequence?: string;
  onApprove?: (approval: ApprovalRequest, notes?: string) => Promise<void>;
  /**
   * Replaces the generic ``POST /approvals/requests`` for targets whose state must
   * change on request (documents go to PENDING_APPROVAL).
   */
  onRequest?: () => Promise<void>;
  /**
   * Module whose write right the request needs: a target's proxy sits behind its
   * own router guard, not ``approvals:write``. Without it the button is hidden.
   */
  requestModule?: string;
  /** Overrides the default reject; see `ApprovalDecisionButtons.onReject`. */
  onReject?: (approval: ApprovalRequest, notes: string) => Promise<void>;
}

/**
 * Confirms first if a consequence is named. A failure is read in the open
 * confirm, or without one in a toast.
 */
function RequestApprovalButton({
  consequence,
  send,
  isRequesting,
  confirmOpen,
  setConfirmOpen,
}: {
  consequence?: string;
  /** Rejects when the request was not sent. */
  send: () => Promise<void>;
  isRequesting: boolean;
  confirmOpen: boolean;
  setConfirmOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation("approvals");
  const sendUnasked = () =>
    send().catch((err: unknown) =>
      toast.error(extractApiError(err, t("request.requestFailed"))),
    );
  return (
    <div className="flex items-center gap-2">
      {/* Outline: the document's action bar owns the primary, and approval is
      an optional gate. */}
      <Button
        variant="outline"
        size="sm"
        leftIcon={<Send size={16} />}
        onClick={() =>
          consequence ? setConfirmOpen(true) : void sendUnasked()
        }
        isLoading={isRequesting}
      >
        {t("request.requestApproval")}
      </Button>
      {consequence && (
        <ConfirmDialog
          open={confirmOpen}
          title={t("request.requestConfirmTitle")}
          message={consequence}
          confirmLabel={t("request.requestConfirmLabel")}
          errorFallback={t("request.requestFailed")}
          onConfirm={async () => {
            await send();
            setConfirmOpen(false);
          }}
          onCancel={() => setConfirmOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * The button, the missing-workflow notice, or nothing. Only a `false` "workflow
 * configured" blocks: `undefined` (loading, error) leaves it to the API.
 */
function RequestAffordance({
  targetType,
  canRequest,
  consequence,
  send,
  isRequesting,
}: {
  targetType: string;
  canRequest: boolean;
  consequence?: string;
  send: () => Promise<void>;
  isRequesting: boolean;
}) {
  const workflowConfigured = useIsWorkflowConfigured(targetType);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Without the right there is neither button nor notice: a warning about a
  // request this reader cannot make is noise.
  if (!canRequest) return null;
  // An open confirm stays: a refusal refreshes this answer, and the reason is
  // read there.
  if (workflowConfigured === false && !confirmOpen) {
    // A state-changing request (reopening a confirmed document) is not the next
    // step, so with no workflow there is nothing to warn about.
    if (consequence) return null;
    return <MissingWorkflowNotice />;
  }
  return (
    <RequestApprovalButton
      consequence={consequence}
      send={send}
      isRequesting={isRequesting}
      confirmOpen={confirmOpen}
      setConfirmOpen={setConfirmOpen}
    />
  );
}

/** An unsettled request: where it sits, who holds it, and the decision buttons. */
function OpenRequest({
  approval,
  onApprove,
  onReject,
}: {
  approval: ApprovalRequest;
  onApprove?: (approval: ApprovalRequest, notes?: string) => Promise<void>;
  onReject?: (approval: ApprovalRequest, notes: string) => Promise<void>;
}) {
  const { t } = useTranslation("approvals");
  const {
    data: members,
    isError: membersFailed,
    error: membersError,
    refetch: refetchMembers,
  } = useOrgMembers();
  const hasAction = useHasApprovalAction(approval);
  const currentUserId = useAuthStore((state) => state.user?.id);

  const memberNameById = new Map(
    (members ?? []).map((m) => [m.id, m.full_name ?? m.email]),
  );

  const currentStageDef = approval.workflow_stages?.find(
    (s) => s.order === approval.current_stage,
  );

  const currentStageApproverIds = currentStageDef?.approver_user_ids ?? [];
  const currentStageApproverNames = currentStageApproverIds
    .map((uid) => memberNameById.get(uid) ?? null)
    .filter((name): name is string => name !== null);

  const pastDecisions =
    approval.decisions?.filter(
      (d) => d.status === "APPROVED" || d.status === "REJECTED",
    ) ?? [];

  // Self-blocked (server says false): the "any approver" hint must not count the
  // requester in.
  const isSelfBlocked =
    approval.created_by === currentUserId &&
    approval.viewer_can_decide === false;

  return (
    <div className="flex flex-col gap-2">
      <ApprovalDeadEndNotice subject={approval} request={approval} />
      {/* The same heading as in the queues. */}
      <p className="mb-1 text-[10px] font-medium uppercase tracking-widest text-on-muted">
        {hasAction
          ? t("dashboard.section.yourAction")
          : t("dashboard.section.awaitingDecision")}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-on-muted">
        <ApprovalBadge
          status={approval.status}
          stage={{
            current: approval.current_stage,
            total: approval.total_stages,
          }}
        />

        {currentStageDef && (
          <span className="inline-flex items-center gap-1">
            <Clock size={12} />
            {stageName(currentStageDef)}
          </span>
        )}

        {currentStageApproverIds.length > 0 ? (
          <span className="inline-flex items-center gap-1">
            <Users size={12} />
            {t("request.approvers")}:{" "}
            {currentStageApproverNames.length > 0 ? (
              currentStageApproverNames.join(", ")
            ) : membersFailed ? (
              <InlineQueryError
                error={membersError}
                onRetry={() => void refetchMembers()}
                className="text-xs"
              />
            ) : (
              currentStageApproverIds.length
            )}
          </span>
        ) : isSelfBlocked ? (
          <span className="inline-flex items-center gap-1">
            <Users size={12} />
            {t("request.ownRequestCannotApprove")}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1">
            <Users size={12} />
            {t("request.anyApprover")}
          </span>
        )}

        {pastDecisions.map((d) => (
          <span key={d.id} className="inline-flex items-center gap-1">
            <CheckCheck size={12} className="text-accent-600" />
            {d.notes?.startsWith(AUTO_PASSED_NOTE_PREFIX)
              ? t("request.autoPassed")
              : t("request.approvedBy", {
                  name: d.approver_name ?? t("request.unknownApprover"),
                })}
          </span>
        ))}
      </div>

      <ApprovalDecisionButtons
        approval={approval}
        onApprove={onApprove}
        onReject={onReject}
      />
    </div>
  );
}

export function ApprovalActions({
  targetType,
  targetId,
  approval,
  requestConsequence,
  onApprove,
  onRequest,
  requestModule,
  onReject,
}: ApprovalActionsProps) {
  const { t } = useTranslation("approvals");

  const requestApproval = useRequestApproval();
  // The right the endpoint checks: approvals, or the target module for its proxy.
  const canRequest = useCanWrite(requestModule ?? "approvals");

  const [isOverrideRequesting, setIsOverrideRequesting] = useState(false);

  const sendRequest = async () => {
    if (onRequest) {
      setIsOverrideRequesting(true);
      try {
        await onRequest();
      } finally {
        setIsOverrideRequesting(false);
      }
    } else {
      await requestApproval.mutateAsync({ targetType, targetId });
    }
    toast.success(t("request.requested"));
  };

  const isRequesting = requestApproval.isPending || isOverrideRequesting;
  const requestAffordance = (
    <RequestAffordance
      targetType={targetType}
      canRequest={canRequest}
      consequence={requestConsequence}
      send={sendRequest}
      isRequesting={isRequesting}
    />
  );

  if (approval === undefined) {
    // Nothing until the answer arrives: guessing "no request" would offer to send
    // an approved document back to the queue.
    return null;
  }

  if (!approval) {
    return requestAffordance;
  }

  if (approval.status === "APPROVED") {
    return (
      <div className="flex flex-col gap-1">
        <ApprovalBadge status={approval.status} />
        {approval.decisions
          ?.filter((d) => d.status === "APPROVED")
          .map((d) => (
            <p key={d.id} className="text-xs text-on-muted">
              {d.notes?.startsWith(AUTO_PASSED_NOTE_PREFIX)
                ? t("request.autoPassed")
                : (d.approver_name ?? t("request.unknownApprover"))}{" "}
              — {d.decided_at ? formatDate(d.decided_at) : ""}
            </p>
          ))}
      </div>
    );
  }

  if (approval.status === "REJECTED") {
    const rejection = approval.decisions?.find((d) => d.status === "REJECTED");
    return (
      <ResolvedRequest
        status={approval.status}
        note={
          rejection?.approver_name
            ? `${t("request.rejectedBy", { name: rejection.approver_name })}${
                rejection.notes ? `: ${rejection.notes}` : ""
              }`
            : null
        }
        request={requestAffordance}
      />
    );
  }

  if (approval.status === "CANCELLED") {
    // A withdrawn request gets its own card: the default branch would offer Approve
    // and Reject, which the API answers with a conflict.
    return (
      <ResolvedRequest
        status={approval.status}
        note={
          approval.cancelled_at
            ? t("request.withdrawnOn", {
                date: formatDate(approval.cancelled_at),
              })
            : null
        }
        request={requestAffordance}
      />
    );
  }

  return (
    <OpenRequest
      approval={approval}
      onApprove={onApprove}
      onReject={onReject}
    />
  );
}
