import { OPEN_APPROVAL_STATES } from "@/modules/approvals/approvalStates";
import {
  useApprovalRequests,
  useEveryApprovalRequest,
} from "@/modules/approvals/hooks/useApprovalRequests";

/**
 * The requests of one tab. The waiting queue is read whole, as it is grouped by
 * who decides; the history tabs are read a page at a time.
 */
export function useQueue(params: {
  status: string;
  search: string | undefined;
  offset: number;
  limit: number;
}) {
  const { status, search, offset, limit } = params;
  const waitingTab = status === OPEN_APPROVAL_STATES;
  const every = useEveryApprovalRequest({ status, search }, waitingTab);
  const paged = useApprovalRequests(
    { status: status || undefined, search, offset, limit },
    { extraEnabled: !waitingTab },
  );
  return {
    waitingTab,
    requests: (waitingTab ? every.data : paged.data?.items) ?? [],
    total: paged.data?.total ?? 0,
    isLoading: waitingTab ? every.isLoading : paged.isLoading,
    isError: waitingTab ? every.isError : paged.isError,
    error: waitingTab ? every.error : paged.error,
    refetch: () => void (waitingTab ? every.refetch() : paged.refetch()),
  };
}
