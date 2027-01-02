import { useCallback, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDocumentLineNames } from "./useDocumentLineNames";
import { useAppMutation } from "@/lib/api/mutationFactory";
import {
  documentsApi,
  type DocumentsListParams,
} from "@/modules/warehouse/api/documents";
import type {
  CorrectionCreate,
  DocumentCompletePayload,
  DocumentCreate,
  DocumentTrackingPayload,
  DocumentUpdate,
  RegisterParams,
  RegisterRowsParams,
  RegisterRowsResponse,
  ReturnCreate,
} from "@/modules/warehouse/types";
import { queryKeys } from "@/hooks/queries/keys";
import { sendOnePress, type Press } from "@/modules/warehouse/lib/sendOnePress";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { invalidation } from "@/lib/api/invalidation";

export function useDocuments(params?: DocumentsListParams) {
  return useModuleQuery("warehouse", {
    queryKey: [...queryKeys.documents.all, params],
    queryFn: () => documentsApi.list(params),
    refetchOnWindowFocus: "always",
  });
}

export function useDocument(id: string | undefined) {
  const query = useQuery({
    queryKey: queryKeys.documents.detail(id!),
    queryFn: () => documentsApi.getById(id!),
    enabled: !!id,
  });
  const named = useDocumentLineNames(query.data);
  return named === query.data ? query : { ...query, data: named };
}

/** The document fetched on demand, for a form opened before something else (the
 * line import) wrote to it, so saving does not overwrite the new lines.
 */
export function useFetchDocument() {
  const queryClient = useQueryClient();
  return useCallback(
    (id: string) =>
      queryClient.fetchQuery({
        queryKey: queryKeys.documents.detail(id),
        queryFn: () => documentsApi.getById(id),
      }),
    [queryClient],
  );
}

/**
 * Write a DRAFT, with `confirm` confirmed in the same call, so that a refusal
 * leaves no draft. A caller with its own press passes `key`; otherwise the hook
 * holds one while the answer is owed, so Save after a lost answer returns the
 * same document, and a changed form is a new one.
 */
export function useCreateDocument() {
  const press = useRef<Press | null>(null);
  return useAppMutation(
    ({
      data,
      key,
      confirm,
    }: {
      data: DocumentCreate;
      key?: string;
      confirm?: boolean;
    }) =>
      key
        ? documentsApi.create(data, key, confirm)
        : sendOnePress(press, data, (own) =>
            documentsApi.create(data, own, confirm),
          ),
    (qc, _data, { confirm }) => {
      invalidation.documents(qc);
      // A stop at approval moves the document into the approvers' queue.
      if (confirm) invalidation.notifications(qc);
    },
  );
}

/** The one-screen actions: a whole document created and posted in one call. */
export function usePostNewDocument() {
  return useAppMutation(
    ({
      data,
      key,
      confirmSurplus,
    }: {
      data: DocumentCreate;
      key: string;
      confirmSurplus?: boolean;
    }) => documentsApi.postNew(data, key, confirmSurplus),
    (qc) => {
      invalidation.documents(qc);
      // A stop at approval moves the document into the approvers' queue.
      invalidation.notifications(qc);
    },
  );
}

export function useUpdateDocument() {
  return useAppMutation(
    ({
      id,
      data,
      version,
    }: {
      id: string;
      data: DocumentUpdate;
      /** The copy the edit was made on; a newer one refuses it (409). */
      version?: number;
    }) => documentsApi.update(id, data, version),
    (qc, _data, { id }) => {
      // With the id: an edit can cross the approval threshold, and the confirm
      // dialog reads that answer.
      invalidation.documents(qc, id);
    },
  );
}

export function useConfirmDocument() {
  return useAppMutation(
    (id: string) => documentsApi.confirm(id),
    (qc, _data, id) => {
      invalidation.documents(qc, id);
    },
  );
}

/** The one-step action: confirm and post the draft in one call. */
function usePostDocumentNow() {
  return useAppMutation(
    (vars: { id: string; data?: DocumentTrackingPayload }) =>
      documentsApi.postNow(vars.id, vars.data),
    (qc, _data, vars) => {
      invalidation.documents(qc, vars.id);
      // A receipt may leave a backorder; approval moves queues and
      // notifications.
      invalidation.notifications(qc);
    },
  );
}

export function useImportOpeningStock() {
  return useAppMutation(
    ({
      file,
      mapping,
      targetLocationId,
    }: {
      file: File;
      mapping: unknown;
      targetLocationId: string;
    }) => documentsApi.importOpeningStock(file, mapping, targetLocationId),
    (qc) => {
      invalidation.documents(qc);
    },
  );
}

export function useDuplicateDocument() {
  return useAppMutation(
    (id: string) => documentsApi.duplicate(id),
    (qc) => {
      invalidation.documents(qc);
    },
  );
}

export function useCompleteDocument() {
  return useAppMutation(
    ({ id, data }: { id: string; data?: DocumentCompletePayload }) =>
      documentsApi.complete(id, data),
    (qc) => {
      invalidation.documents(qc);
    },
  );
}

export function useSetLineTarget() {
  return useAppMutation(
    ({
      docId,
      lineId,
      targetLocationId,
    }: {
      docId: string;
      lineId: string;
      targetLocationId: string | null;
    }) => documentsApi.setLineTarget(docId, lineId, targetLocationId),
    (qc) => {
      invalidation.documents(qc);
    },
  );
}

/** Write one module's fields on a saved document, or on one of its lines. */
export function useSetDocumentMetaData() {
  return useAppMutation(documentsApi.setMetaData, (qc) => {
    invalidation.documents(qc);
  });
}

export function useCancelDocument() {
  return useAppMutation(
    (input: string | { id: string; reason?: string }) =>
      documentsApi.cancel(
        typeof input === "string" ? input : input.id,
        typeof input === "string" ? undefined : input.reason,
      ),
    (qc) => {
      invalidation.documents(qc);
      // Withdrawing the approval request marks its notice read.
      invalidation.notifications(qc);
    },
  );
}

/** Reverse a just-posted receipt, issue or move in one call. */
export function useUndoDocument() {
  return useAppMutation(
    (id: string) => documentsApi.undo(id),
    (qc, _data, id) => {
      // The original too: the same call writes its "reversed by".
      invalidation.documents(qc, id);
    },
  );
}

export function useDeleteDocument() {
  return useAppMutation(
    (id: string) => documentsApi.delete(id),
    (qc) => {
      invalidation.documents(qc);
      // Withdrawing the approval request marks its notice read.
      invalidation.notifications(qc);
    },
  );
}

export function useDocumentRegister(params: RegisterParams) {
  return useModuleQuery("warehouse", {
    queryKey: queryKeys.documents.register(params),
    queryFn: () => documentsApi.getRegisterSummary(params),
    refetchOnWindowFocus: "always",
    extraEnabled: !!params.date_from && !!params.date_to,
  });
}

/** One page of a group's documents. The filters are in the key, so a change
 * starts at offset 0; `enabled` is off while the group is collapsed. */
export function useDocumentRegisterRows(
  params: RegisterRowsParams,
  enabled = true,
) {
  return useModuleQuery<RegisterRowsResponse>("warehouse", {
    queryKey: queryKeys.documents.registerRows(params),
    queryFn: () => documentsApi.getRegisterRows(params),
    refetchOnWindowFocus: "always",
    extraEnabled: !!params.date_from && !!params.date_to && enabled,
  });
}

export function useCreateCorrection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CorrectionCreate) => documentsApi.createCorrection(data),
    onSettled: () => {
      invalidation.documents(queryClient);
    },
  });
}

export function useDocumentCorrections(documentId: string) {
  return useQuery({
    queryKey: queryKeys.documents.corrections(documentId),
    queryFn: () => documentsApi.listCorrections(documentId),
    enabled: !!documentId,
  });
}

export function useCreateReturn() {
  return useAppMutation(
    ({ documentId, data }: { documentId: string; data: ReturnCreate }) =>
      documentsApi.createReturn(documentId, data),
    (qc) => {
      invalidation.documents(qc);
    },
  );
}

export function useDocumentWorkflow() {
  const createDocument = useCreateDocument();
  const updateDocument = useUpdateDocument();
  const confirmDocument = useConfirmDocument();
  const completeDocument = useCompleteDocument();
  const postDocumentNow = usePostDocumentNow();
  const cancelDocument = useCancelDocument();
  const deleteDocument = useDeleteDocument();
  const undoDocument = useUndoDocument();

  return {
    createDocument,
    updateDocument,
    confirmDocument,
    completeDocument,
    postDocumentNow,
    cancelDocument,
    deleteDocument,
    undoDocument,
    isSavingDraft: createDocument.isPending || updateDocument.isPending,
    isTransitionPending:
      confirmDocument.isPending ||
      completeDocument.isPending ||
      postDocumentNow.isPending ||
      cancelDocument.isPending ||
      deleteDocument.isPending ||
      undoDocument.isPending,
  };
}
