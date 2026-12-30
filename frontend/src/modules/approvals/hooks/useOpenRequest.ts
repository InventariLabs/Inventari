import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { useApprovalRequest } from "@/modules/approvals/hooks/useApprovalRequests";
import { useQueuedSearchParams } from "@/module-sdk";

/**
 * Which request is open. The address names a picked one; beside the list the
 * first one stands open until then. On a single pane opening is a history entry,
 * so Back returns to the list.
 */
export function useOpenRequest(ordered: ApprovalRequest[], onePane: boolean) {
  const navigate = useNavigate();
  const [searchParams, writeParams] = useQueuedSearchParams();
  const picked = searchParams.get("request");

  // Held, so a refetch that reorders the queue does not swap the request under a
  // half-typed note.
  const [held, setHeld] = useState<string | null>(null);
  const first = ordered.some((r) => r.id === held)
    ? held
    : (ordered[0]?.id ?? null);
  useEffect(() => setHeld(first), [first]);

  const selectedId = picked ?? (onePane ? null : first);
  const row = ordered.find((r) => r.id === selectedId);
  const single = useApprovalRequest(selectedId, row);

  // Set once this screen has put a detail on the history, so closing it can pop.
  const pushed = useRef(false);
  const drop = () => writeParams((next) => next.delete("request"));

  return {
    picked,
    // The row stands in when the single read fails; it only lacks the lines.
    selected: selectedId ? (single.data ?? row) : undefined,
    readError: single.isError ? single.error : null,
    retryRead: () => void single.refetch(),
    drop,
    select: (id: string) => {
      pushed.current = onePane;
      writeParams((next) => next.set("request", id), { push: onePane });
    },
    afterDecision: () => {
      setHeld(null);
      if (!picked) return;
      if (pushed.current) {
        pushed.current = false;
        navigate(-1);
      } else drop();
    },
  };
}
