/**
 * Who confirmed a document and who approved it are two facts, and the card
 * names both. The confirmation stamp survives the approval; for older rows,
 * whose approval overwrote it, the detail API reads it back from the audit
 * journal.
 */
export interface DocumentApprovalDecision {
  status: string;
  decided_at?: string | null;
  decided_by?: string | null;
  decided_by_name?: string | null;
}

export interface DocumentApprovalTrace {
  status?: string | null;
  created_at?: string | null;
  created_by_name?: string | null;
  decisions?: DocumentApprovalDecision[];
}

export interface DocumentConfirmation {
  at: string | null;
  by: string | null;
  byName: string | null;
}

/**
 * The hand that closed the request. A stage decides, not the request, so a
 * fully approved request has one approving decision per stage, and the last one
 * counts.
 */
function lastApprovingDecision(
  approval: DocumentApprovalTrace,
): DocumentApprovalDecision | null {
  const approved = (approval.decisions ?? [])
    .filter((d) => d.status === "APPROVED" && d.decided_at)
    .sort((a, b) =>
      (a.decided_at as string) < (b.decided_at as string) ? -1 : 1,
    );
  return approved[approved.length - 1] ?? null;
}

export function documentConfirmation(doc: {
  status: string;
  confirmed_at?: string | null;
  confirmed_by?: string | null;
  confirmed_by_name?: string | null;
  approval?: DocumentApprovalTrace | null;
}): DocumentConfirmation | null {
  // The stamp means "confirmed" only past these states: a document waiting for
  // approval has the stamp of its submission, and a draft may carry a leftover.
  if (doc.status === "DRAFT" || doc.status === "PENDING_APPROVAL") return null;

  const stamp: DocumentConfirmation = {
    at: doc.confirmed_at ?? null,
    by: doc.confirmed_by ?? null,
    byName: doc.confirmed_by_name ?? null,
  };
  if (!stamp.at && !stamp.by) return null;
  return stamp;
}

export function documentConfirmedAt(
  doc: Parameters<typeof documentConfirmation>[0],
): string | null {
  return documentConfirmation(doc)?.at ?? null;
}

/** Nothing while the request is undecided or ended other than approved. */
export function documentApprover(doc: {
  approval?: DocumentApprovalTrace | null;
}): DocumentConfirmation | null {
  const approval = doc.approval;
  if (approval?.status !== "APPROVED") return null;
  const decided = lastApprovingDecision(approval);
  if (!decided) return null;
  return {
    at: decided.decided_at ?? null,
    by: decided.decided_by ?? null,
    byName: decided.decided_by_name ?? null,
  };
}
