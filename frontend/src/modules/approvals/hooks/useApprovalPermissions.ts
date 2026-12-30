/**
 * Frontend checks of the API's `approvals:approve`, `:configure` and `:read`
 * grants (declared in the backend `manifest.json`, read from GET /auth/me), so
 * users do not meet 403 toasts.
 */
import { useHasPermission } from "@/hooks/useHasPermission";
import { useAuthStore } from "@/store/authStore";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";

export function useCanDecideApprovals(): boolean {
  return useHasPermission("approvals:approve");
}

/**
 * The grant plus the server's rules (no self-approval unless allowed, named
 * stages are exclusive), which the grant alone misses.
 */
export function useCanDecideOnApproval(
  approval: ApprovalRequest | null | undefined,
): boolean {
  const hasGrant = useCanDecideApprovals();
  return !!approval && mayDecide(approval, hasGrant);
}

/**
 * The server verdict covers delegation (a named person with only read) and
 * self-requests; the local grant decides only for legacy null.
 */
export function mayDecide(
  approval: ApprovalRequest,
  hasGrant: boolean,
): boolean {
  if (approval.viewer_can_decide === true) return true;
  return hasGrant && approval.viewer_can_decide !== false;
}

export function useCanConfigureWorkflows(): boolean {
  return useHasPermission("approvals:configure");
}

/**
 * Without read or configure the workflow list is a filtered empty 200, so ask
 * this before claiming "no workflows".
 */
export function useCanReadWorkflows(): boolean {
  const canRead = useHasPermission("approvals:read");
  const canConfigure = useHasPermission("approvals:configure");
  return canRead || canConfigure;
}

/** Withdrawing takes back one's own request, so /cancel needs no permission. */
export function canWithdrawApproval(
  approval: ApprovalRequest,
  currentUserId: string | undefined,
): boolean {
  return (
    !!currentUserId &&
    approval.created_by === currentUserId &&
    (approval.status === "PENDING" || approval.status === "IN_PROGRESS")
  );
}

/** For an honest "Your Action" label. Nullable so callers can ask before early returns. */
export function useHasApprovalAction(
  approval: ApprovalRequest | null | undefined,
): boolean {
  const canDecide = useCanDecideOnApproval(approval);
  const currentUserId = useAuthStore((state) => state.user?.id);

  if (!approval) return false;

  return canDecide || canWithdrawApproval(approval, currentUserId);
}
