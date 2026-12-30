import { useAppMutation } from "@/lib/api/mutationFactory";
import { invalidation } from "@/lib/api/invalidation";

import {
  approvalsApi,
  type ApprovalRequest,
} from "@/modules/approvals/api/approvals";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { queryKeys } from "@/hooks/queries/keys";

export function useApprovalRequests(
  params?: {
    target_type?: string;
    status?: string;
    search?: string;
    offset?: number;
    limit?: number;
  },
  options?: {
    /** ANDed with module-enabled; false when the caller has a better per-target read. */
    extraEnabled?: boolean;
  },
) {
  return useModuleQuery("approvals", {
    queryKey: queryKeys.approvals.requestList(params),
    queryFn: () => approvalsApi.listRequests(params),
    extraEnabled: options?.extraEnabled,
  });
}

export function useEveryApprovalRequest(
  params: { status: string; search?: string },
  enabled: boolean,
) {
  return useModuleQuery("approvals", {
    queryKey: queryKeys.approvals.requestList({ ...params, every: true }),
    queryFn: () => approvalsApi.listEveryRequest(params),
    extraEnabled: enabled,
  });
}

/**
 * One request with what its list row leaves out (`target_lines`); the row
 * stands in until it arrives.
 */
export function useApprovalRequest(
  id: string | null,
  row: ApprovalRequest | undefined,
) {
  return useModuleQuery("approvals", {
    // Under `requests`, so a decision refreshes it with the list.
    queryKey: [...queryKeys.approvals.requests, "one", id],
    queryFn: () => approvalsApi.getRequest(id as string),
    extraEnabled: !!id,
    placeholderData: row,
  });
}

export function useRequestApproval() {
  return useAppMutation(
    ({ targetType, targetId }: { targetType: string; targetId: string }) =>
      approvalsApi.requestApproval(targetType, targetId),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.approvals.requests });
      // Refresh the documents "Awaiting My Approval" queue too.
      qc.invalidateQueries({ queryKey: queryKeys.documents.awaitingApproval });
    },
  );
}

export function useApproveStage() {
  return useAppMutation(
    ({ id, notes }: { id: string; notes?: string }) =>
      approvalsApi.approveStage(id, notes),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.approvals.requests });
      // Refresh the documents "Awaiting My Approval" queue too.
      qc.invalidateQueries({ queryKey: queryKeys.documents.awaitingApproval });
      // Settled requests clear their notices server-side.
      invalidation.notifications(qc);
    },
  );
}

export function useRejectRequest() {
  return useAppMutation(
    ({ id, notes }: { id: string; notes?: string }) =>
      approvalsApi.rejectRequest(id, notes),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.approvals.requests });
      // Refresh the documents "Awaiting My Approval" queue too.
      qc.invalidateQueries({ queryKey: queryKeys.documents.awaitingApproval });
      // Settled requests clear their notices server-side.
      invalidation.notifications(qc);
    },
  );
}

export function useCancelRequest() {
  return useAppMutation(
    ({ id }: { id: string }) => approvalsApi.cancelRequest(id),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.approvals.requests });
      // Refresh the documents "Awaiting My Approval" queue too.
      qc.invalidateQueries({ queryKey: queryKeys.documents.awaitingApproval });
      // Settled requests clear their notices server-side.
      invalidation.notifications(qc);
      // Withdrawing also moves the document out of PENDING_APPROVAL, so it and
      // its approval read are refetched.
      qc.invalidateQueries({ queryKey: queryKeys.documents.all });
      qc.invalidateQueries({ queryKey: queryKeys.documents.approvalAll });
      // And a purchase order's approval-requirement answer changes.
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all });
    },
  );
}
