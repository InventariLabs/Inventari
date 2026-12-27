import { AlertTriangle, Bell } from "lucide-react";
import { useApprovalRequests } from "@/modules/approvals/hooks/useApprovalRequests";
import { useCanDecideApprovals } from "@/modules/approvals/hooks/useApprovalPermissions";
import { OPEN_APPROVAL_STATES } from "@/modules/approvals/approvalStates";
import type { ActionItem } from "@/lib/moduleRegistry";

export function useApprovalActionItems(): ActionItem[] {
  // All open states: PENDING alone misses requests part-way through stages.
  const { data, isError } = useApprovalRequests({
    status: OPEN_APPROVAL_STATES,
  });
  // Without the grant there is nothing to act on.
  const canDecide = useCanDecideApprovals();
  if (!canDecide) return [];
  // A failed read is not an empty queue; link to it.
  if (isError) {
    return [
      {
        id: "approvals-unavailable",
        labelKey: "approvals:launcher.actionItems.unavailableLabel",
        icon: AlertTriangle,
        severity: "error",
        linkTo: "/approvals",
      },
    ];
  }
  const count = data?.total ?? 0;
  if (count === 0) return [];
  // `labelKey` plus interpolation, so the feed translates and plurals work.
  return [
    {
      id: "approvals-pending",
      labelKey: "approvals:launcher.actionItems.pendingLabel",
      labelValues: { count },
      icon: Bell,
      severity: "warning",
      linkTo: `/approvals?status=${OPEN_APPROVAL_STATES}`,
      count,
    },
  ];
}
