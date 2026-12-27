import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import LoadingSpinner from "@/components/LoadingSpinner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { formatQuantityValue } from "@/utils/formatters";
import { WmsStartFailure } from "@/modules/warehouse/components/WmsStartFailure";
import { queryKeys } from "@/hooks/queries/keys";
import { extractApiError } from "@/lib/errors";
import { useWmsPicking } from "@/modules/warehouse/hooks/useWmsPicking";
import type { WmsPickingFailureContext } from "@/modules/warehouse/hooks/useWmsPicking";
import { useScanRefusal } from "@/modules/warehouse/hooks/useScanRefusal";
import WmsPickCoverageGate from "./WmsPickCoverageGate";
import WmsPickingActive from "./WmsPickingActive";
import { WmsSkipConfirm } from "../WmsSkipConfirm";
import WmsPickingSummary from "./WmsPickingSummary";
import WmsShortPickDialog from "./WmsShortPickDialog";
import type { WmsPickLine } from "@/modules/warehouse/api/documents";
import type { ShipmentCreate } from "@/modules/warehouse/api/shipments";
import { unitLabel } from "@/lib/i18nHelpers";
import type { ShipmentDraft } from "../shipping/shipmentDraft";
import ScanRefusal from "../ScanRefusal";
import { buzzRefusal } from "../refusalBuzz";
import { pickRefusal } from "./pickRefusal";
import { stillOpen } from "./documentGroups";

interface Props {
  documentId: string;
  /** Picks these dispatches in one session; `documentId` is the first. */
  documentIds?: string[];
  /**
   * Leaving the summary. `completed` asks the caller to complete the one
   * document the session covered, which `documentId` names: a list's selection
   * is not always the session's.
   */
  onClose: (
    completed?: boolean,
    shipment?: ShipmentCreate,
    documentId?: string,
  ) => void;
  /** The approval engine blocked the session start. */
  onRequestApproval?: () => void | Promise<void>;
  /** Offered on the summary of a dispatch: close without completing, to pack. */
  onPack?: (shipment: ShipmentDraft, documentId: string) => void;
  /** The dispatch stays inside the company: its summary asks for no carrier. */
  withoutCarrier?: boolean;
}

// A line without a batch has none to promise: say so instead of "it expects ".
function wrongLotMessage(t: TFunction, code: string, lot?: string | null) {
  return lot
    ? t("picking.toast.wrong_lot", { code, lot })
    : t("picking.toast.wrong_lot_unplanned", { code });
}

function announcePicked(
  t: TFunction,
  result: {
    product_name: string | null;
    picked_quantity: number;
    uom_symbol: string | null;
  },
) {
  toast.success(
    t("picking.toast.picked", {
      product: result.product_name ?? "",
      qty: result.picked_quantity,
      uom: unitLabel(t, result.uom_symbol),
    }),
  );
}

// What a failed action says when the API offered no sentence of its own, as
// after a 5xx. Each key is spelled out so the i18n gate reads the call sites.
function failureSentence(
  t: TFunction,
  context: WmsPickingFailureContext,
  product?: string | null,
) {
  const sentences: Record<WmsPickingFailureContext, string> = {
    scan: t("picking.error.scan_failed"),
    short_pick: t("picking.error.short_pick_failed"),
    // Named when the line is known: the sentence sits under the list, beside
    // rows it is not about.
    skip: product
      ? t("picking.error.skip_failed_named", { product })
      : t("picking.error.skip_failed"),
    undo: t("picking.error.undo_failed"),
    complete: t("picking.error.complete_failed"),
    cancel: t("picking.error.cancel_failed"),
  };
  return sentences[context];
}

function announceScan(
  t: TFunction,
  result: Awaited<ReturnType<ReturnType<typeof useWmsPicking>["scan"]>>,
  lotName?: string,
) {
  if (!result) return;
  if (result.status === "picked") {
    announcePicked(t, result);
    // The scan named another batch than the row promised: it is booked as
    // picked, and the picker is told which one the plan meant.
    if (result.planned_lot_name) {
      toast.warning(
        t("picking.toast.lot_changed", {
          lot: result.lot_name ?? "",
          planned: result.planned_lot_name,
        }),
      );
    }
  } else if (result.status === "wrong_lot") {
    toast.error(wrongLotMessage(t, lotName ?? "", result.lot_name));
  } else if (result.status === "lot_too_small") {
    toast.error(
      t("picking.toast.lot_too_small", { lot: result.lot_name ?? "" }),
    );
  } else if (result.status === "shelf_confirmed") {
    toast.success(
      t("picking.toast.shelf_confirmed", { location: result.shelf }),
    );
  } else if (result.status === "shelf_required") {
    toast.error(t("picking.toast.shelf_required", { location: result.shelf }));
  } else if (result.status === "wrong_shelf") {
    toast.error(t("picking.toast.wrong_shelf", { location: result.shelf }));
  } else if (result.status === "over_quantity") {
    toast.error(
      t("picking.toast.over_quantity", {
        qty: result.picked_quantity,
        expected: result.expected_quantity,
        uom: unitLabel(t, result.uom_symbol),
      }),
    );
  } else if (result.status === "rejected") {
    toast.error(t("picking.toast.document_closed"));
  } else if (result.status === "all_picked") {
    toast(t("picking.toast.all_picked"));
  } else if (
    result.status === "not_found" ||
    result.status === "not_in_document" ||
    result.status === "already_picked" ||
    result.status === "line_skipped" ||
    result.status === "short_pick_confirmed"
  ) {
    // Refusals are shown beside the field; short picks use their own handler.
  } else {
    const unhandled: never = result.status;
    return unhandled;
  }
}

/**
 * Asked before a line is recorded in full over what nobody scanned. A refused
 * quantity leaves the question open with the server's sentence in it.
 */
function FillQuestion({
  line,
  error,
  onConfirm,
  onClose,
}: {
  line: WmsPickLine | null;
  error: string | null;
  /** Resolves false when the server refused the quantity. */
  onConfirm: (lineId: string, quantity: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation("warehouse");
  // The session's error may be left from an earlier action, so it is shown only
  // once this question's own confirm was refused.
  const [refused, setRefused] = useState(false);
  return (
    <ConfirmDialog
      open={line !== null}
      title={t("picking.fill_confirm.title")}
      message={t("picking.fill_confirm.message", {
        product: line?.product_name ?? "",
        qty: formatQuantityValue(
          line ? line.expected_quantity - line.picked_quantity : 0,
        ),
        uom: unitLabel(t, line?.uom_symbol),
      })}
      confirmLabel={t("picking.fill_confirm.confirm")}
      onConfirm={async () => {
        if (!line) return;
        setRefused(false);
        const recorded = await onConfirm(
          line.id,
          Number(line.expected_quantity),
        );
        if (recorded) onClose();
        else setRefused(true);
      }}
      onCancel={() => {
        setRefused(false);
        onClose();
      }}
    >
      {refused && error && <ScanRefusal message={error} />}
    </ConfirmDialog>
  );
}

// Why a session would not start: the API's own translated sentence when it gave
// one (a 4xx), else the generic line (a 500).
function startFailureMessage(
  t: TFunction,
  heldSession: { holderName: string; own: boolean } | null,
  errorCode: string | null,
  errorStatus: number,
  error: string | null,
) {
  if (heldSession !== null) {
    return heldSession.own
      ? t("picking.error.session_own")
      : t("picking.error.session_held", { owner: heldSession.holderName });
  }
  if (errorCode === "APPROVAL_REQUIRED") {
    return t("picking.error.approval_required");
  }
  if (errorStatus === 403) return t("picking.error.refused");
  return error ?? t("picking.error.start_failed");
}

function WmsPickingView({
  documentId,
  documentIds,
  onClose,
  onRequestApproval,
  onPack,
  withoutCarrier,
}: Props) {
  const { t } = useTranslation("warehouse");
  // The caller's own session that blocked a start over several documents is
  // continued through a document it holds, and every later call addresses that
  // one.
  const [resumedFrom, setResumedFrom] = useState<string | null>(null);
  const sessionDocumentId = resumedFrom ?? documentId;
  const sessionDocumentIds = resumedFrom ? [resumedFrom] : documentIds;
  const {
    state,
    isLoading,
    error,
    errorCode,
    errorStatus,
    errorContext,
    errorLineId,
    heldSession,
    releaseHeldSession,
    takeOverHeldSession,
    startSession,
    scan,
    confirmShortPick,
    skipLine,
    undoLine,
    completeSession,
    cancelSession,
    requestShortPick,
    cancelShortPick,
    reset,
  } = useWmsPicking(sessionDocumentId, sessionDocumentIds);

  const sessionError =
    error ??
    (errorContext
      ? failureSentence(
          t,
          errorContext,
          state.lines.find((line) => line.id === errorLineId)?.product_name,
        )
      : null);

  const queryClient = useQueryClient();

  // React StrictMode runs the mount effect twice in dev, and a second start
  // fails with "session already exists".
  const startedRef = useRef(false);

  useEffect(() => {
    if (state.phase === "idle" && !startedRef.current) {
      startedRef.current = true;
      startSession();
    }
  }, [state.phase, startSession]);

  useEffect(() => {
    if (resumedFrom !== null) void startSession();
  }, [resumedFrom, startSession]);

  // Picking changes the done quantities of the document behind the sheet.
  const invalidateDocument = () => {
    queryClient.invalidateQueries({
      // The register behind a multi-document session shows every one of them.
      queryKey: documentIds
        ? queryKeys.documents.all
        : queryKeys.documents.detail(documentId),
    });
  };

  // The last scan can end the session with no handler here, and the summary's
  // links would open the documents as cached from before the picking.
  useEffect(() => {
    if (state.phase === "completed") {
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
    }
  }, [state.phase, queryClient]);

  // The two ways past someone else's session on the document: take it over with
  // the scans already made, or put the holder's scans back. The reader's own
  // session starts next. A take-over opens the session through its own
  // document, as a list start would meet it as the caller's own and be refused
  // again.
  const handleHeldSession = async (
    act: () => Promise<unknown>,
    resumeFrom?: string,
  ) => {
    const failure = await act();
    if (failure !== null) {
      toast.error(extractApiError(failure, t("picking.error.start_failed")));
      return;
    }
    invalidateDocument();
    if (resumeFrom !== undefined && documentIds) setResumedFrom(resumeFrom);
    else startSession();
  };

  // The last refused scan, said beside the scan field.
  const [refusal, setRefusal] = useScanRefusal(
    state.lines,
    (line) => line.picked_quantity,
  );

  const handleScan = async (
    barcode: string,
    quantity: number,
    lotName?: string,
  ) => {
    const result = await scan(barcode, quantity, lotName);
    if (result?.status === "rejected") invalidateDocument();
    const refusal = pickRefusal(t, result, barcode);
    setRefusal(refusal);
    if (refusal) buzzRefusal();
    announceScan(t, result, lotName);
  };

  const handleUndoLine = async (line: WmsPickLine) => {
    const undone = await undoLine(line.id);
    // Only when the server undid it: a refusal (a package already holds the
    // goods) shows its own sentence, and no toast belongs beside it.
    if (undone)
      toast(t("picking.toast.undo", { product: line.product_name ?? "" }));
  };

  const handleShortPickConfirm = async (
    lineId: string,
    pickedQty: number,
    code?: string,
    reason?: string,
    replaceScans?: boolean,
  ) => {
    const result = await confirmShortPick(
      lineId,
      pickedQty,
      code,
      reason,
      replaceScans,
    );
    // A refused quantity announces nothing. A full pick made through this
    // dialog reports what a scan would, not a shortage.
    if (!result) return false;
    if (result.status === "shelf_required") {
      toast.error(
        t("picking.toast.shelf_required", { location: result.shelf }),
      );
    } else if (result.status === "picked") {
      announcePicked(t, result);
    } else {
      toast(t("picking.toast.short_confirmed"));
    }
    return true;
  };

  // The rest of a line without scanning it: the document's own expectation,
  // with no discrepancy. It goes through the shortfall form's door, which books
  // a quantity without a scan. It asks first: the button is one tap from the
  // row, and what it adds is marked as never scanned.
  const [fillAsk, setFillAsk] = useState<WmsPickLine | null>(null);

  // A skip leaves the line unpicked and is one tap from the row, so it asks
  // first. It asks no reason, unlike a short pick: the server keeps none for a
  // skip, and the line stays on the list with an Undo.
  const [skipAsk, setSkipAsk] = useState<WmsPickLine | null>(null);

  const handleSkipLine = async (lineId: string) => {
    // The server may refuse the skip (a package already holds what the line
    // picked), and then no toast.
    const skipped = await skipLine(lineId);
    if (skipped) toast(t("picking.toast.skipped"));
  };

  const handleComplete = async () => {
    const closed = await completeSession();
    invalidateDocument();
    // Only when the server closed it, so its refusal never appears under a
    // green "completed" toast.
    if (closed) toast.success(t("picking.toast.completed"));
  };

  const handleCancel = async () => {
    const cancelled = await cancelSession();
    invalidateDocument();
    // A refused cancel leaves the session open server-side: keep the sheet and
    // the refusal, as reset() would wipe both.
    if (!cancelled) return;
    reset();
    onClose();
  };

  const handleClose = () => {
    // Closing the sheet puts nothing back: the recorded scans stay counted
    // server-side and the next start hands this session back. Putting things
    // back is the Cancel button's job.
    invalidateDocument();
    reset();
    onClose();
  };

  if (state.phase === "idle") {
    // A failed start (a 409 APPROVAL_REQUIRED, say) leaves the phase "idle".
    // Branch on `errorStatus`, not `error`: a 500 carries no message worth
    // showing, and testing the message would leave a blank view.
    if (errorStatus !== null) {
      const isApprovalRequired = errorCode === "APPROVAL_REQUIRED";
      const refused = errorStatus === 403;
      return (
        <WmsStartFailure
          message={startFailureMessage(
            t,
            heldSession,
            errorCode,
            errorStatus,
            error,
          )}
          dialogLabel={t("picking.title")}
          closeLabel={t("picking.close")}
          onClose={() => onClose()}
          refused={refused || heldSession !== null}
          heldSession={
            heldSession === null
              ? undefined
              : {
                  owner: heldSession.holderName,
                  own: heldSession.own,
                  onTakeOver: () =>
                    heldSession.own
                      ? setResumedFrom(heldSession.documentId)
                      : handleHeldSession(
                          takeOverHeldSession,
                          heldSession.documentId,
                        ),
                  onRelease: () => handleHeldSession(releaseHeldSession),
                }
          }
          // Only the server's own failure can pass on a second try; a refusal
          // repeats itself.
          retry={
            errorStatus < 500
              ? undefined
              : { label: t("picking.error.retry"), onRetry: startSession }
          }
          requestApproval={
            isApprovalRequired && onRequestApproval
              ? {
                  label: t("picking.error.request_approval"),
                  onRequest: onRequestApproval,
                }
              : undefined
          }
        />
      );
    }
    if (isLoading) {
      return (
        <div className="flex justify-center py-10">
          <LoadingSpinner />
        </div>
      );
    }
    return null;
  }

  if (state.phase === "completed" && state.session) {
    const open = stillOpen(state.session, state.lines);
    // The one the sheet was opened from may be among those already closed.
    const openDocumentId =
      open.session.documents[0]?.document_id ?? sessionDocumentId;
    // Closing completes the document only when the session is that one
    // document's; a session over several leaves each to be packed and completed
    // on its own. Both counts matter: a list passes its ids even when it ticked
    // one, and Resume passes one row's id while its session may cover more.
    const completesDocument =
      (sessionDocumentIds?.length ?? 1) <= 1 &&
      open.session.documents.length <= 1;
    // The last scan can close the session by itself, with nothing refreshed
    // since, and the Pack step reads the picked quantities from the document.
    const leave = (then: () => void) => {
      invalidateDocument();
      reset();
      then();
    };
    return (
      <WmsPickingSummary
        session={open.session}
        lines={open.lines}
        completesDocument={completesDocument}
        onUndoSkip={(line) => void handleUndoLine(line)}
        onAnswerSkip={(line, code) => void confirmShortPick(line.id, 0, code)}
        isLoading={isLoading}
        error={sessionError}
        onClose={(shipment) =>
          leave(() =>
            completesDocument
              ? onClose(true, shipment, openDocumentId)
              : onClose(false, shipment),
          )
        }
        // The document keeps what was picked and waits for its Pack step or its
        // own Complete.
        onLeave={() => leave(() => onClose(false))}
        withoutCarrier={withoutCarrier}
        onPack={
          onPack &&
          ((shipment) => leave(() => onPack(shipment, openDocumentId)))
        }
      />
    );
  }

  if (state.phase === "cancelled") {
    return null;
  }

  return (
    <div className="relative">
      <WmsPickingActive
        session={state.session!}
        lines={state.lines}
        isLoading={isLoading}
        error={sessionError}
        refusal={refusal}
        onScan={handleScan}
        onFullPick={setFillAsk}
        onUndoLine={handleUndoLine}
        onShortPick={(line) => requestShortPick(line.id)}
        onSkipLine={setSkipAsk}
        onComplete={handleComplete}
        onCancel={handleCancel}
        onClose={handleClose}
      />

      <WmsSkipConfirm
        line={skipAsk}
        title={t("picking.skip_confirm_title")}
        message={(product) => t("picking.skip_confirm_message", { product })}
        confirmLabel={t("picking.skip_line")}
        onConfirm={(line) => {
          setSkipAsk(null);
          void handleSkipLine(line.id);
        }}
        onCancel={() => setSkipAsk(null)}
      />

      <FillQuestion
        line={fillAsk}
        error={sessionError}
        onConfirm={handleShortPickConfirm}
        onClose={() => setFillAsk(null)}
      />

      {state.phase === "short_pick" && state.shortPickLine && (
        <WmsShortPickDialog
          line={state.shortPickLine}
          isLoading={isLoading}
          onConfirm={handleShortPickConfirm}
          onCancel={cancelShortPick}
        />
      )}
    </div>
  );
}

/**
 * Opens the picking sheet over the dispatches that came through the coverage
 * gate: all of the selection, or only those the person kept after seeing what
 * was short.
 */
export default function WmsPickingWithCoverage(props: Props) {
  const [chosen, setChosen] = useState<string[] | null>(null);
  if (chosen === null) {
    return (
      <WmsPickCoverageGate
        documentIds={props.documentIds ?? [props.documentId]}
        onReady={setChosen}
        onClose={() => props.onClose()}
      />
    );
  }
  return (
    <WmsPickingView
      {...props}
      documentId={chosen[0]}
      documentIds={props.documentIds && chosen}
    />
  );
}
