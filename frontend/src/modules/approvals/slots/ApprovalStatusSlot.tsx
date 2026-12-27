import { InlineQueryError } from "@/components/ui/QueryResult";
import { ApprovalActions } from "@/modules/approvals/components/ApprovalActions";
import { useApprovalRequests } from "@/modules/approvals/hooks/useApprovalRequests";
import { pickLatestRequest } from "@/modules/approvals/lib/pickLatestRequest";
import type { SlotDataMap } from "@/lib/moduleRegistry/slotProps";

export function ApprovalStatusSlot({
  data,
}: {
  data: SlotDataMap["approval_status_badge"];
}) {
  const { targetType, targetId, requestModule } = data;

  // The target's own read decides the request; the type list (scoped by
  // approvals:read, missing others' requests) is only a fallback.
  const holdsRequestRead = "approval" in data;

  const {
    data: requests,
    isError,
    error,
    refetch,
  } = useApprovalRequests(
    { target_type: targetType },
    { extraEnabled: !holdsRequestRead },
  );

  // A failed read must not read as "no request", which offers to raise one.
  if (isError) {
    return <InlineQueryError error={error} onRetry={() => void refetch()} />;
  }

  const matching = (requests?.items ?? []).filter(
    (r) => r.target_id === targetId,
  );

  const latest = holdsRequestRead ? data.approval : pickLatestRequest(matching);

  return (
    <ApprovalActions
      targetType={targetType}
      targetId={targetId}
      requestModule={requestModule}
      requestConsequence={data.requestConsequence}
      approval={latest}
      onApprove={
        data.onApprove
          ? async (request, notes) => {
              // The dialog's note goes to the module's approve endpoint.
              await data.onApprove?.(request.id, notes);
            }
          : undefined
      }
      onRequest={
        data.onRequest
          ? async () => {
              await data.onRequest?.();
            }
          : undefined
      }
      onReject={
        data.onReject
          ? async (request, notes) => {
              await data.onReject?.(request.id, notes);
            }
          : undefined
      }
    />
  );
}
