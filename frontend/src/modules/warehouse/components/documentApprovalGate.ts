import { useMemo } from "react";
import { useModules } from "@/contexts/ModulesContext";
import { useHasPermission } from "@/hooks/useHasPermission";

/**
 * What the approval state of a document means for the page: whether the
 * request is open, and whether execution is refused for want of one.
 */
interface ApprovalGateInput {
  docStatus?: string | null;
  approvalsEnabled: boolean;
  requirement?: { approval_required?: boolean; workflow_configured?: boolean };
  approval?: { status?: string | null } | null;
}

export interface ApprovalGate {
  hasPendingApproval: boolean;
  /** Approval is required and none is open or granted. */
  approvalRequiredNoRequest: boolean;
  /** ...and no workflow is active, so a request cannot be raised either. */
  approvalWorkflowMissing: boolean;
  /** The reader may set up the missing workflow themselves. */
  canConfigureApprovals?: boolean;
}

/** Where an account that may configure approvals adds the missing workflow. */
export const NEW_DOCUMENT_WORKFLOW_PATH =
  "/approvals/workflows?new=1&target=document";

function approvalGate(input: ApprovalGateInput): ApprovalGate {
  const status = input.approval?.status;
  const hasPendingApproval = status === "PENDING" || status === "IN_PROGRESS";
  return {
    hasPendingApproval,
    approvalRequiredNoRequest:
      input.docStatus === "CONFIRMED" &&
      input.approvalsEnabled &&
      input.requirement?.approval_required === true &&
      status !== "APPROVED" &&
      !hasPendingApproval,
    approvalWorkflowMissing: input.requirement?.workflow_configured === false,
  };
}

/**
 * The state a document is worked in. One parked for a module switched off
 * since (`hold_stood_down`) is worked as the confirmed document it was: the
 * server starts a session on it and posts it, and its badge still says what
 * the row holds.
 */
export function workingStatus(doc: {
  status: string;
  hold_stood_down?: boolean;
}): string {
  return doc.hold_stood_down ? "CONFIRMED" : doc.status;
}

/**
 * Whether the server never said if an approval is required. A read that
 * failed is not the answer "none needed"; the count keeps that true while a
 * retry is in flight, when the query is pending rather than in error.
 */
export function requirementUnknown(
  approvalsEnabled: boolean,
  query: { data: unknown; errorUpdateCount: number },
): boolean {
  return (
    approvalsEnabled && query.data === undefined && query.errorUpdateCount > 0
  );
}

/** Execution the server would refuse is disabled instead of failing late. */
export function executionBlocked(gate: ApprovalGate): boolean {
  return gate.hasPendingApproval || gate.approvalRequiredNoRequest;
}

/** Why execution is blocked, as a translation key, or none. */
export function executionHintKey(gate: ApprovalGate): string | undefined {
  if (gate.hasPendingApproval) return "warehouse:actions.approvalPendingHint";
  if (!gate.approvalRequiredNoRequest) return undefined;
  if (!gate.approvalWorkflowMissing) {
    return "warehouse:actions.approvalRequiredHint";
  }
  return gate.canConfigureApprovals
    ? "warehouse:actions.approvalNoWorkflowAdminHint"
    : "warehouse:actions.approvalNoWorkflowHint";
}

/** The execution form opens only for a document the server would let through. */
export function executionPanelVisible(
  isConfirmed: boolean,
  executionOpen: boolean,
  gate: ApprovalGate,
  docType: string,
  scanSessionOpen = false,
): boolean {
  return (
    isConfirmed &&
    executionOpen &&
    !gate.approvalRequiredNoRequest &&
    docType !== "CORRECTION" &&
    !scanSessionOpen
  );
}

/** Stable across renders while the three reads are unchanged. */
export function useApprovalGate(
  docStatus: ApprovalGateInput["docStatus"],
  requirement: ApprovalGateInput["requirement"],
  approval: ApprovalGateInput["approval"],
): ApprovalGate {
  const { isModuleEnabled } = useModules();
  const approvalsEnabled = isModuleEnabled("approvals");
  const canConfigureApprovals = useHasPermission("approvals:configure");
  return useMemo(
    () => ({
      ...approvalGate({ docStatus, approvalsEnabled, requirement, approval }),
      canConfigureApprovals,
    }),
    [docStatus, approvalsEnabled, requirement, approval, canConfigureApprovals],
  );
}
