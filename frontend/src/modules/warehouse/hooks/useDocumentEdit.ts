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
 * Saves an edited draft, naming the copy the form was filled from. The form
 * does not follow a refetch, so if someone else saved in between, the save is
 * refused and the conflict's refresh closes the form.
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
