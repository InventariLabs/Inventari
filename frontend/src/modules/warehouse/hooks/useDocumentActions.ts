import { useExecuteDoor } from "@/modules/warehouse/hooks/useExecuteDoor";
import { documentTitle } from "@/modules/warehouse/lib/documentTitle";
import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  apiErrorStatus,
  extractApiError,
  extractApiErrorCode,
  extractApiErrorField,
} from "@/lib/errors";
import { downloadDocumentPdf } from "@/modules/warehouse/lib/downloadDocumentPdf";
import {
  UNDOABLE_DOCUMENT_TYPES,
  holdsGoodsBack,
  postedNothing,
  undoLabelKey,
  type DocumentCompletePayload,
  type DocumentTrackingPayload,
  type WarehouseDocument,
} from "@/modules/warehouse/types";
import { useSessionCompletion } from "./usePickingHandOff";
import { useConfirmRefusalToast } from "./useConfirmRefusalToast";
import { useHashWindow } from "./useHashWindow";
import { useReceiptExpiryQuestion } from "./useReceiptExpiryQuestion";

/** Which irreversible step the detail page's confirm dialog is asking about. */
export type ConfirmAction =
  | "confirm"
  | "cancel"
  | "delete"
  | "postNow"
  | "undo"
  | "applyCorrection"
  | null;

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Copy the document and take the reader to it; a refusal keeps its own words. */
async function duplicateDocument(
  doc: WarehouseDocument | undefined,
  context: {
    mutateAsync: (id: string) => Promise<WarehouseDocument>;
    navigate: (path: string) => void;
    t: Translate;
  },
): Promise<void> {
  if (!doc) return;
  try {
    const copy = await context.mutateAsync(doc.id);
    toast.success(
      context.t("actions.duplicateSuccess", {
        number: documentTitle(context.t, copy),
      }),
    );
    context.navigate(`/warehouse/documents/${copy.id}`);
  } catch (error: unknown) {
    // The call's own refusal, not the page query's `error`: a 403 must not read
    // as a malfunction.
    toast.error(extractApiError(error, context.t("actions.duplicateError")));
  }
}

/**
 * Reverse a just-posted document. Under an approval policy the answer is
 * PENDING_APPROVAL and stock moves on approval. A refusal (400/409) means later
 * movements used the stock, so the toast offers a correction; other failures
 * offer nothing.
 */
function undoDocument(
  id: string,
  context: {
    mutate: (
      id: string,
      opts?: {
        onSuccess?: (data?: WarehouseDocument) => void;
        onError?: (err: unknown) => void;
      },
    ) => void;
    navigate: (path: string) => void;
    onOpenCorrection?: () => void;
    t: Translate;
  },
): void {
  context.mutate(id, {
    onSuccess: (reversal) => {
      if (reversal?.status === "PENDING_APPROVAL") {
        toast.success(context.t("toast.undoPendingApproval"));
        return;
      }
      toast.success(
        context.t("toast.undone", { number: reversal?.number ?? "" }),
        {
          action: reversal
            ? {
                label: context.t("actions.viewReversal"),
                onClick: () =>
                  context.navigate(`/warehouse/documents/${reversal.id}`),
              }
            : undefined,
        },
      );
    },
    onError: (err) => {
      const status = apiErrorStatus(err);
      // While an open document holds the goods, a correction has nothing to
      // take off either.
      const correctable =
        (status === 400 || status === 409) &&
        extractApiErrorCode(err) !== "DOCUMENT_UNDO_HELD_BY_OPEN_DOCUMENT";
      toast.error(extractApiError(err, context.t("errors.undoFailed")), {
        action:
          correctable && context.onOpenCorrection
            ? {
                label: context.t("actions.correct"),
                onClick: context.onOpenCorrection,
              }
            : undefined,
      });
    },
  });
}

/**
 * The answer to a completed document. A short receipt's toast links its
 * backorder, a full posting's offers Undo: the worker may never reopen the
 * document page.
 */
function announceCompletion(
  completed: WarehouseDocument | undefined,
  context: {
    navigate: (path: string) => void;
    runUndo: (id: string) => void;
    t: Translate;
    setExecutionOpen: (open: boolean) => void;
  },
): void {
  // It only records a movement another step made: "Stock updated" would be
  // untrue and the server would refuse the Undo.
  if (completed?.stock_already_applied) {
    toast.success(context.t("toast.completedRecordOnly"));
    context.setExecutionOpen(false);
    return;
  }
  if (completed?.generated_backorder_id) {
    toast.success(
      context.t("backorder.createdToast", {
        number: documentTitle(context.t, {
          number: completed.generated_backorder_number ?? "",
          type: completed.type,
        }),
      }),
      {
        action: {
          label: context.t("backorder.viewBackorder"),
          onClick: () =>
            context.navigate(
              `/warehouse/documents/${completed.generated_backorder_id}`,
            ),
        },
      },
    );
  } else {
    const movedNothing = postedNothing(completed?.lines);
    const canUndo =
      completed !== undefined &&
      completed.status === "COMPLETED" &&
      UNDOABLE_DOCUMENT_TYPES.has(completed.type) &&
      !completed.reversed_by_id &&
      !completed.corrects_document_id &&
      !holdsGoodsBack(completed.lines) &&
      !movedNothing;
    if (canUndo && completed) {
      toast.success(context.t("toast.completed"), {
        action: {
          label: context.t(undoLabelKey(completed.type)),
          onClick: () => context.runUndo(completed.id),
        },
      });
    } else {
      toast.success(
        context.t(movedNothing ? "toast.completedNothing" : "toast.completed"),
      );
    }
  }
  context.setExecutionOpen(false);
}

interface UseDocumentActionsProps {
  docId: string | undefined;
  /** The document the page shows — what the PDF is built from. */
  doc?: WarehouseDocument;
  /** Current document status — a CONFIRMED correction re-applies without
   * re-confirming (retry path). */
  docStatus?: string;
  /** Duplicate the document; the hook moves the reader to the copy. */
  duplicateMutation: {
    mutateAsync: (id: string) => Promise<WarehouseDocument>;
  };
  confirmMutation: {
    mutate: (
      id: string,
      opts?: {
        onSuccess?: (data?: WarehouseDocument) => void;
        onError?: (err: unknown) => void;
      },
    ) => void;
    isPending: boolean;
  };
  /** The one-step action: confirm and post the draft in one call. */
  postNowMutation: {
    mutate: (
      payload: { id: string; data?: DocumentTrackingPayload },
      opts?: {
        onSuccess?: (data?: WarehouseDocument) => void;
        onError?: (err: unknown) => void;
      },
    ) => void;
    isPending: boolean;
  };
  completeMutation: {
    mutate: (
      payload: { id: string; data?: DocumentCompletePayload },
      opts?: {
        onSuccess?: (data?: WarehouseDocument) => void;
        onError?: (err: unknown) => void;
      },
    ) => void;
    isPending: boolean;
  };
  cancelMutation: {
    mutate: (
      input: string | { id: string; reason?: string },
      opts?: {
        onSuccess?: () => void;
        onError?: (err: unknown) => void;
      },
    ) => void;
    isPending: boolean;
  };
  deleteMutation: {
    mutate: (
      id: string,
      opts?: {
        onSuccess?: () => void;
        onError?: (err: unknown) => void;
      },
    ) => void;
    isPending: boolean;
  };
  /** Reverse a just-posted document; answers with the reversal it wrote. */
  undoMutation: {
    mutate: (
      id: string,
      opts?: {
        onSuccess?: (data?: WarehouseDocument) => void;
        onError?: (err: unknown) => void;
      },
    ) => void;
    isPending: boolean;
  };
  /** Open the correction form — where a refused undo sends the reader. */
  onOpenCorrection?: () => void;
}

export function useDocumentActions({
  docId,
  doc,
  docStatus,
  duplicateMutation,
  confirmMutation,
  postNowMutation,
  completeMutation,
  cancelMutation,
  deleteMutation,
  undoMutation,
  onOpenCorrection,
}: UseDocumentActionsProps) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [isPdfDownloading, setIsPdfDownloading] = useState(false);
  const toastConfirmRefusal = useConfirmRefusalToast(doc?.partner_id);
  const [executionOpen, setExecutionOpen] = useHashWindow("#execute");
  const door = useExecuteDoor(doc, executionOpen, setExecutionOpen);

  const handleDownloadPdf = useCallback(() => {
    void downloadDocumentPdf(doc, t, setIsPdfDownloading);
  }, [doc, t]);

  const duplicateMutateAsync = duplicateMutation.mutateAsync;
  const handleDuplicate = useCallback(
    () =>
      duplicateDocument(doc, {
        mutateAsync: duplicateMutateAsync,
        navigate,
        t,
      }),
    [doc, duplicateMutateAsync, navigate, t],
  );

  const undoMutate = undoMutation.mutate;
  const runUndo = useCallback(
    (id: string) =>
      undoDocument(id, {
        mutate: undoMutate,
        navigate,
        onOpenCorrection,
        t,
      }),
    [undoMutate, navigate, onOpenCorrection, t],
  );

  const reportCompletion = useCallback(
    (completed?: WarehouseDocument) =>
      announceCompletion(completed, {
        navigate,
        runUndo,
        t,
        setExecutionOpen,
      }),
    [navigate, runUndo, setExecutionOpen, t],
  );

  const reportPostNow = useCallback(
    (data?: WarehouseDocument) => {
      // The one-step action posts the stock, or parks the document for an
      // approval that posts it.
      if (data?.status === "PENDING_APPROVAL") {
        toast.success(t("toast.pendingApproval"));
      } else {
        reportCompletion(data);
      }
      setConfirmAction(null);
    },
    [reportCompletion, t],
  );

  // A record kept in another unit than its card refuses completion with
  // RECORD_UNIT_MISMATCH. It is a question: the retry carries the confirmation
  // on the same payload.
  const [unitMismatch, setUnitMismatch] = useState<{
    product: string;
    templateUnit: string;
    chosenUnit: string;
    payload: DocumentCompletePayload;
  } | null>(null);

  const askUnitChoice = useCallback(
    (err: unknown, payload: DocumentCompletePayload) => {
      if (extractApiErrorCode(err) !== "RECORD_UNIT_MISMATCH") return false;
      setUnitMismatch({
        product: extractApiErrorField(err, "product") ?? "",
        templateUnit: extractApiErrorField(err, "template_unit") ?? "",
        chosenUnit: extractApiErrorField(err, "chosen_unit") ?? "",
        payload,
      });
      return true;
    },
    [],
  );

  const handleCompletionRefused = useCallback(
    (err: unknown) => {
      toastConfirmRefusal(err, t("errors.completeFailed"));
    },
    [t, toastConfirmRefusal],
  );

  const handlePostNowRefused = useCallback(
    (err: unknown) => {
      toastConfirmRefusal(err, t("errors.postNowFailed"));
      setConfirmAction(null);
    },
    [t, toastConfirmRefusal],
  );

  const expiryQuestion = useReceiptExpiryQuestion({
    doc,
    docId,
    complete: completeMutation.mutate,
    postNow: postNowMutation.mutate,
    onCompleted: reportCompletion,
    onPosted: reportPostNow,
    askAnotherQuestion: askUnitChoice,
    onCompletionRefused: handleCompletionRefused,
  });

  const handleCompletionError = expiryQuestion.handleCompletionError;

  const handlePostNowError = useCallback(
    (err: unknown) => {
      // The expiry question replaces the confirm dialog; answering it posts the
      // same draft.
      if (expiryQuestion.askFromError("post", {}, err)) {
        setConfirmAction(null);
        return;
      }
      handlePostNowRefused(err);
    },
    [expiryQuestion, handlePostNowRefused],
  );

  const confirmMutate = confirmMutation.mutate;
  const completeMutate = completeMutation.mutate;

  // A missing correction item comes with a code and the product name,
  // translated here rather than echoing the server's English.
  const showCorrectionCompleteError = useCallback(
    (err: unknown) => {
      if (extractApiErrorCode(err) === "CORRECTION_ITEM_MISSING") {
        const product = extractApiErrorField(err, "product") ?? "";
        toast.error(t("errors.correctionItemMissing", { product }));
        return;
      }
      // A correction has no execution payload: the retry carries only the
      // confirmation.
      if (askUnitChoice(err, {})) return;
      handleCompletionRefused(err);
    },
    [askUnitChoice, handleCompletionRefused, t],
  );

  const runApplyCorrection = useCallback(() => {
    if (!docId) return;
    const completeCorrection = () =>
      completeMutate(
        { id: docId },
        {
          onSuccess: () => toast.success(t("toast.correctionApplied")),
          onError: showCorrectionCompleteError,
        },
      );
    // A failed first attempt leaves it CONFIRMED: retry only the completion.
    if (docStatus === "CONFIRMED") {
      completeCorrection();
      return;
    }
    confirmMutate(docId, {
      onSuccess: completeCorrection,
      onError: (err) =>
        toast.error(extractApiError(err, t("errors.confirmFailed"))),
    });
    // The stable `mutate` functions, not the mutation objects, which are new
    // every render.
  }, [
    docId,
    docStatus,
    confirmMutate,
    completeMutate,
    showCorrectionCompleteError,
    t,
  ]);

  const handleAction = useCallback(
    (reason?: string) => {
      if (!confirmAction || !docId) return;
      // Undo answers with the reversal document and has its own toast and link.
      if (confirmAction === "undo") {
        setConfirmAction(null);
        runUndo(docId);
        return;
      }
      // A correction books stock, so it asks first, then confirms and
      // completes.
      if (confirmAction === "applyCorrection") {
        setConfirmAction(null);
        runApplyCorrection();
        return;
      }
      if (confirmAction === "postNow") {
        postNowMutation.mutate(
          { id: docId },
          { onSuccess: reportPostNow, onError: handlePostNowError },
        );
        return;
      }
      if (confirmAction === "cancel") {
        // The dialog holds the typed reason, so it stays open on a refusal and
        // shows it.
        return new Promise<void>((resolve, reject) => {
          cancelMutation.mutate(reason ? { id: docId, reason } : docId, {
            onSuccess: () => {
              toast.success(t("toast.cancelled"));
              setConfirmAction(null);
              resolve();
            },
            onError: reject,
          });
        });
      }
      const mutationMap = {
        confirm: confirmMutation,
        delete: deleteMutation,
      };
      const toastMap = {
        confirm: {
          success: t("toast.confirmed"),
          error: t("errors.confirmFailed"),
        },
        delete: {
          success: t("toast.deleted"),
          error: t("errors.deleteFailed"),
        },
      };
      mutationMap[confirmAction].mutate(docId, {
        onSuccess: (data) => {
          // Over the approval threshold a confirm answers PENDING_APPROVAL:
          // "ready for execution" would mislead.
          if (
            confirmAction === "confirm" &&
            data?.status === "PENDING_APPROVAL"
          ) {
            toast.success(t("toast.pendingApproval"));
          } else {
            toast.success(toastMap[confirmAction].success);
          }
          setConfirmAction(null);
          if (confirmAction === "delete") {
            navigate("/warehouse");
          }
        },
        onError: (err) => {
          toastConfirmRefusal(err, toastMap[confirmAction].error);
          setConfirmAction(null);
        },
      });
    },
    [
      confirmAction,
      docId,
      confirmMutation,
      postNowMutation,
      cancelMutation,
      deleteMutation,
      reportPostNow,
      handlePostNowError,
      runUndo,
      runApplyCorrection,
      toastConfirmRefusal,
      navigate,
      t,
    ],
  );

  const dismissUnitMismatch = useCallback(() => setUnitMismatch(null), []);

  const askFromError = expiryQuestion.askFromError;
  // The payload can hold typed lots and dates, so the question closes only once
  // it is saved; the dialog says a refusal itself.
  const confirmUnitChoice = useCallback(() => {
    if (!docId || !unitMismatch) return;
    const { payload } = unitMismatch;
    const confirmed = { ...payload, unit_confirmed_over_template: true };
    return new Promise<void>((resolve, reject) => {
      completeMutate(
        { id: docId, data: confirmed },
        {
          onSuccess: (data) => {
            setUnitMismatch(null);
            reportCompletion(data);
            resolve();
          },
          // The retry can stop on the next question (a FEFO line's expiry).
          onError: (err) => {
            if (askFromError("complete", confirmed, err)) {
              setUnitMismatch(null);
              resolve();
            } else if (askUnitChoice(err, confirmed)) {
              resolve();
            } else {
              reject(err);
            }
          },
        },
      );
    });
  }, [
    docId,
    unitMismatch,
    completeMutate,
    reportCompletion,
    askFromError,
    askUnitChoice,
  ]);

  // Asks before booking; handleAction runs the accepted answer.
  const handleApplyCorrection = useCallback(() => {
    setConfirmAction("applyCorrection");
  }, []);

  const handleComplete = useCallback(
    (data: DocumentCompletePayload) => {
      if (!docId) return;
      completeMutation.mutate(
        { id: docId, data },
        {
          onSuccess: reportCompletion,
          onError: (err) => handleCompletionError(err, data),
        },
      );
    },
    [docId, completeMutation, reportCompletion, handleCompletionError],
  );

  /**
   * Close a document a scanning session has finished. The session already wrote
   * the counts onto the lines, so no line payload travels: one would book every
   * unnamed line as delivered in full and erase the shortfall. A dispatch's
   * shipment may ride along, as it names no line.
   */
  const handleSessionComplete = useSessionCompletion(doc, docId, {
    complete: completeMutation.mutate,
    onCompleted: reportCompletion,
    onRefused: handleCompletionError,
  });

  return {
    confirmAction,
    setConfirmAction,
    handleAction,
    handleApplyCorrection,
    handleComplete,
    handleSessionComplete,
    isUndoPending: undoMutation.isPending,
    executionOpen,
    door,
    setExecutionOpen,
    isPdfDownloading,
    handleDownloadPdf,
    handleDuplicate,
    unitMismatch,
    confirmUnitChoice,
    dismissUnitMismatch,
    // The line whose date the door is waiting for, and the two ways to
    // answer it — the same shape for a completion and a one-step posting.
    receiptExpiry: expiryQuestion.prompt,
  };
}
