import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useAuthStore } from "@/store/authStore";
import { isNumberedDocument } from "@/modules/warehouse/lib/documentTitle";

/** The fields of a draft that decide whether its author may discard it. */
export interface DraftDeletionFacts {
  /** The document's number: once it has one, it cannot be deleted. */
  number?: string;
  createdBy?: string;
  /** The document this draft continues, when the application raised it. */
  backorderId?: string | null;
  /** The module that created the document through its API, when one owns it. */
  createdByModule?: string | null;
  /** The draft only records stock another step already took. */
  stockAlreadyApplied?: boolean;
  /** Who asked for the goods, when the draft is somebody's request. */
  requestedBy?: string | null;
}

/**
 * May this account delete a draft? A manager any unnumbered one, a member their
 * own hand-typed one, so a refused correction does not hold its line.
 * Application or module drafts (backorder, record, applied movement) stay a
 * manager's: deleting one would erase goods still owed or stock already moved.
 * A numbered one is cancelled, never deleted.
 */
export function useCanDeleteDraft(draft: DraftDeletionFacts): boolean {
  const canWrite = useCanWrite("warehouse");
  const canManage = useCanManage("warehouse");
  const userId = useAuthStore((s) => s.user?.id);
  if (!canWrite) return false;
  if (isNumberedDocument({ number: draft.number })) return false;
  // Somebody else waits for it: cancelled, it stays on their list and says so.
  if (draft.requestedBy && draft.requestedBy !== userId) return false;
  if (canManage) return true;
  return (
    !!userId &&
    draft.createdBy === userId &&
    !draft.backorderId &&
    !draft.createdByModule &&
    !draft.stockAlreadyApplied
  );
}
