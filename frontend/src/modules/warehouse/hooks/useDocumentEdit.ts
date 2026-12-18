import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useEditConflict } from "@/module-sdk";
import { invalidation } from "@/lib/api/invalidation";
import { useUpdateDocument } from "@/modules/warehouse/hooks/useDocuments";
import type {
  DocumentUpdate,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/**
 * Saving an edited draft from the document form, naming the copy it was made
 * on.
 *
 * The form is filled once, from the document it opened with, and does not
 * follow a refetch: that copy is the one a save names, even when the screen
 * behind the form has since read a newer one. When somebody else saved in
 * between, the save is refused and the conflict's refresh closes the form
 * over the document as it stands now.
 */
export function useDocumentEdit(
  document: WarehouseDocument | undefined,
  onClose: () => void,
) {
  const { t } = useTranslation("warehouse");
  const qc = useQueryClient();
  const mutation = useUpdateDocument();
  const [openedVersion] = useState(document?.version);
  const documentId = document?.id;
  const reload = useCallback(() => {
    invalidation.documents(qc, documentId);
    onClose();
  }, [qc, documentId, onClose]);
  const conflict = useEditConflict(openedVersion, reload);

  const save = (
    id: string,
    data: DocumentUpdate,
    onError: (error: Error) => void,
  ) =>
    mutation.mutate(conflict.named({ id, data }), {
      onSuccess: () => {
        toast.success(t("toast.updated"));
        onClose();
      },
      onError: conflict.onError(onError),
    });

  return { save, conflict, isPending: mutation.isPending };
}
