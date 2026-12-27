import type { ApprovalRequest } from "@/modules/approvals/api/approvals";

/** The endpoint guarantees no date order, so the newest by `created_at` is picked. */
export function pickLatestRequest(
  requests: ApprovalRequest[],
): ApprovalRequest | null {
  if (requests.length === 0) return null;
  return (
    [...requests].sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )[0] ?? null
  );
}
