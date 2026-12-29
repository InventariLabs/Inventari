import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { extractApiError } from "@/lib/errors";
import { useAuthStore } from "@/store/authStore";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import {
  canWithdrawApproval,
  useCanDecideOnApproval,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import {
  useCancelRequest,
  useRejectRequest,
} from "@/modules/approvals/hooks/useApprovalRequests";

export interface DecisionOverrides {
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
}

/** What this reader may do with a request, and doing it. */
export function useApprovalDecision(
  approval: ApprovalRequest,
  { onReject }: Pick<DecisionOverrides, "onReject"> = {},
) {
  const { t } = useTranslation("approvals");
  const currentUserId = useAuthStore((state) => state.user?.id);
  const [isOverrideRejecting, setIsOverrideRejecting] = useState(false);

  const rejectRequest = useRejectRequest();
  const cancelRequest = useCancelRequest();

  const canDecide = useCanDecideOnApproval(approval);
  const canWithdraw = canWithdrawApproval(approval, currentUserId);

  const reject = async (notes: string): Promise<boolean> => {
    try {
      if (onReject) {
        setIsOverrideRejecting(true);
        await onReject(approval, notes);
      } else {
        await rejectRequest.mutateAsync({ id: approval.id, notes });
      }
    } catch (err) {
      toast.error(extractApiError(err, t("request.rejectFailed")));
      return false;
    } finally {
      setIsOverrideRejecting(false);
    }
    toast.success(t("request.rejectedMessage"));
    return true;
  };

  const withdraw = async (): Promise<boolean> => {
    try {
      await cancelRequest.mutateAsync({ id: approval.id });
    } catch (err) {
      toast.error(extractApiError(err, t("request.withdrawFailed")));
      return false;
    }
    toast.success(t("request.withdrawnMessage"));
    return true;
  };

  return {
    canDecide,
    canWithdraw,
    reject,
    withdraw,
    isRejecting: rejectRequest.isPending || isOverrideRejecting,
    isWithdrawing: cancelRequest.isPending,
  };
}
