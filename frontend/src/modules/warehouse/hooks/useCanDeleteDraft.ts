import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useAuthStore } from "@/store/authStore";

/**
 * May this account delete a draft document?
 *
 * A manager may remove any draft; the member who wrote one may discard their
 * own. That second half is what keeps a refused correction from holding its
 * line until a manager is found: the author can delete the draft and correct
 * the original again.
 */
export function useCanDeleteDraft(createdBy: string | undefined): boolean {
  const canWrite = useCanWrite("warehouse");
  const canManage = useCanManage("warehouse");
  const userId = useAuthStore((s) => s.user?.id);
  return canWrite && (canManage || (!!userId && createdBy === userId));
}
