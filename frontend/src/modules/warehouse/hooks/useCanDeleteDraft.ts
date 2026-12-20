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
}

/**
 * May this account delete a draft document?
 *
 * A manager may remove any unnumbered draft; the member who typed one may
 * discard their own hand-typed draft. Drafts the application or a module
 * raised in their name — a backorder, a module's record, a movement already
 * applied — stay a manager's to remove: deleting one would erase goods still
 * owed or stock already moved. A document that already carries a number —
 * one sent back to draft after a rejection — is never deleted: it is
 * cancelled instead, so its number stays on record. The member half is what
 * keeps a refused correction from holding its line until a manager is found:
 * the author can delete the draft and correct the original again.
 */
export function useCanDeleteDraft(draft: DraftDeletionFacts): boolean {
  const canWrite = useCanWrite("warehouse");
  const canManage = useCanManage("warehouse");
  const userId = useAuthStore((s) => s.user?.id);
  if (!canWrite) return false;
  if (isNumberedDocument({ number: draft.number })) return false;
  if (canManage) return true;
  return (
    !!userId &&
    draft.createdBy === userId &&
    !draft.backorderId &&
    !draft.createdByModule &&
    !draft.stockAlreadyApplied
  );
}
