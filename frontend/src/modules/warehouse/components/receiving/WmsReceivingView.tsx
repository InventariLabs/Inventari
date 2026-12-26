import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import LoadingSpinner from "@/components/LoadingSpinner";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { WmsStartFailure } from "@/modules/warehouse/components/WmsStartFailure";
import { queryKeys } from "@/hooks/queries/keys";
import { extractApiError } from "@/lib/errors";
import { useWmsReceiving } from "@/modules/warehouse/hooks/useWmsReceiving";
import type { WmsReceivingFailureContext } from "@/modules/warehouse/hooks/useWmsReceiving";
import { useScanRefusal } from "@/modules/warehouse/hooks/useScanRefusal";
import WmsCartonSheet from "./WmsCartonSheet";
import WmsReceivingActive from "./WmsReceivingActive";
import WmsReceivingPhone from "./WmsReceivingPhone";
import WmsReceivingPhoneDone from "./WmsReceivingPhoneDone";
import { WmsSkipConfirm } from "../WmsSkipConfirm";
import { useSurplusQuestion } from "../SurplusQuestion";
import WmsReceivingSummary from "./WmsReceivingSummary";
import WmsShortReceiveDialog from "./WmsShortReceiveDialog";
import WmsLotExpiryDialog from "./WmsLotExpiryDialog";
import WmsLotPartsSheet from "./WmsLotPartsSheet";
import LotDateQuestion from "@/modules/shared/components/LotDateQuestion";
import { announceScanResult, receivingRefusal } from "./announceScanResult";
import { buzzRefusal } from "../refusalBuzz";
import type {
  WmsReceiveCountTracking,
  WmsReceiveLine,
  WmsReceiveScanResult,
  WmsReceiveTracking,
} from "@/modules/warehouse/api/documents_receiving";
import { useSetLineTarget } from "@/modules/warehouse/hooks/useDocuments";
import { useLineLocations } from "./useLineLocations";
import {
  takePendingFirstCount,
  type PendingFirstCount,
} from "./pendingFirstCount";
import { unitLabel } from "@/lib/i18nHelpers";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/** Below `sm` the session is worked one item at a time, as a phone holds it. */
const PHONE_QUERY = "(max-width: 639px)";

interface Props {
  documentId: string;
  /** The document's status behind the sheet. A document somebody already
   * completed has no receiving left to finish, so its stale summary closes
   * instead of offering a second completion. */
  documentStatus?: string;
  onClose: (completed?: boolean) => void;
  /** Invoked when the session start was blocked by the approval engine. */
  onRequestApproval?: () => void | Promise<void>;
}

/**
 * What the short-receive dialog's answer deserves as a toast.
 *
 * Success is claimed only for a quantity the server accepted, never beside
 * the over-quantity error. A full receive through
 * this dialog gets the scan's own "received" toast, not "short receive
 * confirmed".
 */
function announceShortReceive(t: TFunction, result: WmsReceiveScanResult) {
  if (result.status === "shelf_required") {
    toast.error(
      t("receiving.toast.shelf_required", { location: result.shelf }),
    );
  } else if (result.status === "received") {
    toast.success(
      t("receiving.toast.received", {
        product: result.product_name ?? "",
        qty: result.received_quantity,
        uom: unitLabel(t, result.uom_symbol),
      }),
    );
  } else {
    toast(t("receiving.toast.short_confirmed"));
  }
}

/** A question the server asked before it would book a quantity, and the call to send again with the answer. */
interface LotExpiryAsk {
  productName: string | null;
  /** Set when the lot is on record with another date: which one is right.
   *  Without it the question is what the lot and date are. */
  conflict?: { lotName: string; known: string; stated: string };
  /** What the refused call carried; the answer is written over it. */
  tracking?: WmsReceiveCountTracking;
  /** What the scanned code said, filled in for the person to confirm. */
  read?: {
    lot: string;
    expiry: string;
    expiryOptional: boolean;
    unclear?: boolean;
  };
  resend: (tracking: WmsReceiveCountTracking) => void;
}

/** The question about a lot that a server's answer asks, if it asks one. */
function lotQuestionOf(
  result: WmsReceiveScanResult,
  tracking: WmsReceiveCountTracking | undefined,
  resend: LotExpiryAsk["resend"],
): LotExpiryAsk | null {
  const ask = { productName: result.product_name, tracking, resend };
  if (result.status === "needs_lot_expiry" || result.status === "confirm_lot") {
    return {
      ...ask,
      read: {
        lot: result.lot_name ?? tracking?.batch_number ?? "",
        expiry: result.expiry_date ?? "",
        expiryOptional: result.status === "confirm_lot",
        unclear: result.lot_unclear,
      },
    };
  }
  if (result.status !== "lot_expiry_conflict") return null;
  return {
    ...ask,
    conflict: {
      lotName: result.lot_name ?? "",
      known: result.known_expiry_date ?? "",
      stated: result.expiry_date ?? "",
    },
  };
}

/** The same booking, with the chosen date on the lot that was asked about. */
function withLotDate(
  tracking: WmsReceiveCountTracking | undefined,
  lotName: string,
  chosen: string,
  rejected: string,
): WmsReceiveCountTracking {
  const answer = {
    expiry_date: chosen,
    expiry_suggested: false,
    rejected_expiry_date: rejected,
  };
  if (!tracking?.parts) {
    return { ...tracking, batch_number: lotName, ...answer };
  }
  return {
    ...tracking,
    parts: tracking.parts.map((part) =>
      part.batch_number === lotName ? { ...part, ...answer } : part,
    ),
  };
}

/**
 * Opening the short-receive sheet from the phone's card: the count already
 * set there is what the sheet starts from, instead of the scans.
 */
function useHeldFromCard(
  requestShortReceive: (lineId: string) => void,
  state: { phase: string; shortReceiveLine: WmsReceiveLine | null },
) {
  const sheetLine = shortSheetLineFor(state);
  const [counted, setCounted] = useState<{
    lineId: string;
    quantity: number;
    tracking?: WmsReceiveTracking;
  } | null>(null);
  // What was set for one opening of the sheet does not follow the next, which
  // may come from a row's own button.
  const closed = sheetLine === null;
  useEffect(() => {
    if (closed) setCounted(null);
  }, [closed]);
  const card = counted?.lineId === sheetLine?.id ? counted : null;
  return {
    open: (
      line: WmsReceiveLine,
      quantity: number,
      tracking?: WmsReceiveTracking,
    ) => {
      setCounted({ lineId: line.id, quantity, tracking });
      requestShortReceive(line.id);
    },
    quantity: card?.quantity,
    tracking: card?.tracking,
    sheetLine,
  };
}

/**
 * The line the short-receive sheet is open for. Both sheets share one layer,
 * so while the expiry question it raised is open the sheet is hidden, not
 * unmounted: its resend holds the typed quantity, and Cancel on the question
 * brings the sheet back with that draft still in it.
 */
function shortSheetLineFor(state: {
  phase: string;
  shortReceiveLine: WmsReceiveLine | null;
}): WmsReceiveLine | null {
  return state.phase === "short_receive" ? state.shortReceiveLine : null;
}

function LotExpiryAskDialog({
  ask,
  isLoading,
  serverError,
  onCancel,
}: {
  ask: LotExpiryAsk;
  isLoading: boolean;
  serverError: string | null;
  onCancel: () => void;
}) {
  const { conflict } = ask;
  if (conflict) {
    return (
      <LotDateQuestion
        product={ask.productName ?? ""}
        {...conflict}
        isLoading={isLoading}
        serverError={serverError}
        onChoose={(chosen, rejected) =>
          ask.resend(
            withLotDate(ask.tracking, conflict.lotName, chosen, rejected),
          )
        }
        onCancel={onCancel}
      />
    );
  }
  return (
    <WmsLotExpiryDialog
      // A further scan asks about other goods: the fields start from those.
      key={`${ask.productName}/${ask.read?.lot}/${ask.read?.expiry}`}
      initialLot={ask.read?.lot}
      initialExpiry={ask.read?.expiry}
      expiryOptional={ask.read?.expiryOptional}
      lotUnclear={ask.read?.unclear}
      productName={ask.productName}
      isLoading={isLoading}
      serverError={serverError}
      onConfirm={(batchNumber, expiryDate) =>
        ask.resend({
          ...ask.tracking,
          ...(batchNumber ? { batch_number: batchNumber } : {}),
          ...(expiryDate
            ? { expiry_date: expiryDate, expiry_suggested: false }
            : {}),
        })
      }
      onCancel={onCancel}
    />
  );
}

/**
 * What a failed action says when the API offered no sentence of its own —
 * a 5xx leaves the hook with nothing worth quoting. One entry per action
 * the hook can name, each spelled out so the i18n gate reads the call
 * sites; a hard-coded fallback in the hook was an English sentence on a
 * Polish screen.
 */
function failureSentence(
  t: TFunction,
  context: WmsReceivingFailureContext,
  product?: string | null,
): string {
  const sentences: Record<WmsReceivingFailureContext, string> = {
    scan: t("receiving.error.scan_failed"),
    short_receive: t("receiving.error.short_receive_failed"),
    // Named when the line is known: the sentence sits under the list, beside
    // rows it is not about.
    skip: product
      ? t("receiving.error.skip_failed_named", { product })
      : t("receiving.error.skip_failed"),
    undo: t("receiving.error.undo_failed"),
    complete: t("receiving.error.complete_failed"),
    cancel: t("receiving.error.cancel_failed"),
  };
  return sentences[context];
}

/** The sentence for a failed action the API said nothing about, naming the
 * line it was about when there was one. */
function sessionFailure(
  t: TFunction,
  context: WmsReceivingFailureContext | null,
  lines: { id: string; product_name?: string | null }[],
  lineId: string | null,
): string | null {
  if (!context) return null;
  const product = lines.find((line) => line.id === lineId)?.product_name;
  return failureSentence(t, context, product);
}

/**
 * The sheet a refused or failed start leaves: what stopped it, and the ways
 * out that failure offers — take over or release a held session, ask for an
 * approval, or try again.
 */
function ReceivingStartFailure({
  error,
  errorCode,
  errorStatus,
  holderName,
  onTakeOver,
  onRelease,
  onRetry,
  onRequestApproval,
  onClose,
}: {
  error: string | null;
  errorCode: string | null;
  errorStatus: number;
  /** Whose session holds the document, when that is why the start failed. */
  holderName: string | null;
  onTakeOver: () => Promise<void>;
  onRelease: () => Promise<void>;
  onRetry: () => void;
  onRequestApproval?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const isApprovalRequired = errorCode === "APPROVAL_REQUIRED";
  const refused = errorStatus === 403;
  return (
    <WmsStartFailure
      message={
        holderName !== null
          ? t("receiving.error.session_held", {
              owner: holderName,
            })
          : isApprovalRequired
            ? t("receiving.error.approval_required")
            : refused
              ? t("receiving.error.refused")
              : // The specific reason when the API gave one (e.g. "an
                // active receiving session already exists"), which for a 4xx is a
                // translated sentence; the generic line when it did not,
                // which is what a 500 leaves behind.
                (error ?? t("receiving.error.start_failed"))
      }
      dialogLabel={t("receiving.title")}
      // A plain close: the sheet's own Cancel button is the named path
      // that cancels, and a ghost button wearing its label offered a
      // cancellation that never happened.
      closeLabel={t("receiving.close")}
      onClose={onClose}
      refused={refused || holderName !== null}
      heldSession={
        holderName === null
          ? undefined
          : {
              owner: holderName,
              onTakeOver,
              onRelease,
            }
      }
      // Only a failure of the server's own can pass on a second try; a
      // refusal repeats itself.
      retry={
        errorStatus < 500
          ? undefined
          : { label: t("receiving.error.retry"), onRetry }
      }
      requestApproval={
        isApprovalRequired && onRequestApproval
          ? {
              label: t("receiving.error.request_approval"),
              onRequest: onRequestApproval,
            }
          : undefined
      }
    />
  );
}

/**
 * The shelves the lines name, and the call that aims a line at another.
 *
 * The floor names a shelf through the route the office page already had:
 * one endpoint validates the destination, one planner recomputes around
 * the choice, and the two screens cannot answer "where does this go"
 * differently. The shelf picker of a row searches a stock flow's set — what
 * may hold stock, never a place a module owns — so the floor cannot aim a
 * pallet at a server rack the office form would not offer either. The places
 * read here are only the ones the lines already name (their code, whether
 * anything stands below them), by id. *onAimed* refreshes
 * the session read, because the plan the rows show is computed on the
 * document's lines, not stored on theirs.
 */
function useFloorShelves(
  documentId: string,
  lines: WmsReceiveLine[],
  onAimed: () => void,
) {
  const { t } = useTranslation("warehouse");
  const locations = useLineLocations(lines);
  const setLineTarget = useSetLineTarget();
  // Whether the shelf was named: the phone names its offer before the count,
  // and stops when refused — with the reason, said here: `mutateAsync` gets
  // no toast from the mutation factory.
  const aim = async (
    line: WmsReceiveLine,
    target: string | null,
  ): Promise<boolean> => {
    try {
      await setLineTarget.mutateAsync({
        docId: documentId,
        lineId: line.document_line_id,
        targetLocationId: target,
      });
    } catch (error) {
      toast.error(extractApiError(error, t("common:errors.actionFailed")));
      return false;
    }
    onAimed();
    return true;
  };
  return {
    ...locations,
    pending: setLineTarget.isPending,
    aim,
  };
}

/**
 * The question asked before a line is skipped, as the picking session asks
 * it, and the skip that follows. The server may refuse the skip, as it may
 * an undo, and the toast follows its answer.
 */
function useSkipAsk(skipLine: (lineId: string) => Promise<boolean>) {
  const { t } = useTranslation("warehouse");
  const [skipAsk, setSkipAsk] = useState<WmsReceiveLine | null>(null);
  const handleSkipLine = async (lineId: string) => {
    const skipped = await skipLine(lineId);
    if (skipped) toast(t("receiving.toast.skipped"));
  };
  return { skipAsk, setSkipAsk, handleSkipLine };
}

/** A summary still on screen over a document somebody already completed: it
 *  has nothing left to post, so the sheet closes instead of offering a
 *  completion the server would refuse. */
function CloseStaleReceivingSummary({ onClose }: { onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    close.current();
  }, []);
  return null;
}

/** One way out of the summary: its button books, every other door only keeps
 *  the document open. */
function summaryExit(
  reset: () => void,
  onClose: (completed?: boolean) => void,
  completed: boolean,
) {
  return () => {
    reset();
    onClose(completed);
  };
}

/**
 * "The rest did not come" with nothing counted on any line: nothing
 * arrived, so there is nothing to post. The session is put away the way the
 * named Cancel does, the receipt stays open for the goods still owed, and
 * the reader is told so — not "Received 0 lines. The goods are in stock"
 * over a numbered, completed receipt with nothing on it.
 */
function nothingCounted(lines: WmsReceiveLine[]): boolean {
  return !lines.some((line) => line.received_quantity > 0);
}

/**
 * The session put away, then the sheet closed — with a sentence, when the
 * reader is owed one. A refused cancel leaves the session open server-side:
 * the sheet and the refusal sentence stay, and closing would wipe both.
 */
function putAway(
  cancelSession: () => Promise<boolean>,
  refresh: () => void,
  close: () => void,
) {
  return async (said?: string) => {
    const cancelled = await cancelSession();
    refresh();
    if (!cancelled) return;
    if (said) toast(said);
    close();
  };
}

/** A gate the screen holds shut itself: `opened` resolves at once unless
 *  `hold` was called and `release` not yet. */
function useHold() {
  const [held, setHeld] = useState(false);
  const gate = useRef({ opened: Promise.resolve(), open: () => {} });
  const hold = useCallback(() => {
    gate.current.opened = new Promise<void>((resolve) => {
      gate.current.open = resolve;
    });
    setHeld(true);
  }, []);
  const release = useCallback(() => {
    gate.current.open();
    setHeld(false);
  }, []);
  const opened = useCallback(() => gate.current.opened, []);
  return { held, hold, release, opened };
}

export default function WmsReceivingView({
  documentId,
  documentStatus,
  onClose,
  onRequestApproval,
}: Props) {
  const { t } = useTranslation("warehouse");
  const queryClient = useQueryClient();
  const {
    state,
    isLoading,
    error,
    errorCode,
    errorStatus,
    errorContext,
    errorLineId,
    arrivedCompleted,
    heldSession,
    releaseHeldSession,
    takeOverHeldSession,
    startSession,
    scan,
    refreshPlans,
    confirmShortReceive: confirmShort,
    skipLine,
    finishWithoutRest,
    undoLine,
    completeSession,
    cancelSession,
    requestShortReceive,
    cancelShortReceive,
    reset,
  } = useWmsReceiving(documentId);
  const isPhone = useMediaQuery(PHONE_QUERY);
  // A summary reached on a phone stays until its own button completes the
  // document: answering a skipped line decides what the line became, not
  // that the stock is booked. The phone's automatic ending belongs to the
  // deliveries that never showed a summary.
  const [summaryShown, setSummaryShown] = useState(false);
  // Once the phone's ending has posted the document, the delivery ends on that
  // screen: a window widened afterwards must not bring back a summary whose
  // button would complete the document again.
  const [postedOnPhone, setPostedOnPhone] = useState(false);
  useEffect(() => {
    if (state.phase !== "completed") {
      setSummaryShown(false);
      setPostedOnPhone(false);
    }
  }, [state.phase]);

  const sessionError =
    error ?? sessionFailure(t, errorContext, state.lines, errorLineId);

  // the document page reads its data through React Query and does not
  // refetch when a receiving session ends — invalidate the document detail so
  // "Done 0 / Planned 1" refreshes to the received counts without a reload.
  const invalidateDocument = () => {
    queryClient.invalidateQueries({
      queryKey: queryKeys.documents.detail(documentId),
    });
  };

  // When the start was refused because someone else's session holds the
  // document, the dialog offers two ways out: take the session over with the
  // scans already made, or put the holder's scans back. Either way the
  // reader's own session starts next. Without them the refusal is a dead
  // end — the document waits for a holder who walked away.
  const handleHeldSession = async (act: () => Promise<unknown>) => {
    const failure = await act();
    if (failure !== null) {
      toast.error(extractApiError(failure, t("receiving.error.start_failed")));
      return;
    }
    invalidateDocument();
    startSession();
  };

  const shelves = useFloorShelves(documentId, state.lines, () => {
    invalidateDocument();
    void refreshPlans();
  });

  // Guard against React StrictMode double-invoking the mount effect in dev:
  // a second start would fail with "session already exists" (structured error).
  const startedRef = useRef(false);
  useEffect(() => {
    if (state.phase === "idle" && !startedRef.current) {
      startedRef.current = true;
      startSession();
    }
  }, [state.phase, startSession]);

  // A scan the server answered with "needs_lot_expiry", waiting for the lot
  // and date the worker reads off the pack. A tap on "Receive full amount" or
  // the short-receive sheet is asked the same way and sends its own call again
  // with them, which is why the ask holds the resend rather than a barcode.
  const [lotExpiryAsk, setLotExpiryAsk] = useState<LotExpiryAsk | null>(null);
  // A count past the over-receipt tolerance, asked of a worker who may
  // receive over it. The same call goes again with the answer.
  const surplus = useSurplusQuestion();

  const heldFromCard = useHeldFromCard(requestShortReceive, state);
  // A carton's code, waiting for the person to say which line it is of.
  const [carton, setCarton] = useState<WmsReceiveScanResult | null>(null);
  // The line whose count is being shared out between lots, from the phone.
  const [splitting, setSplitting] = useState<{
    line: WmsReceiveLine;
    quantity: number;
    tracking?: WmsReceiveTracking;
  } | null>(null);

  // Which lots a line is in is read from the server: the rows here only keep
  // counts. A booking can only change them on a line that is in several
  // already, by sharing a count out, or by naming a lot over goods it holds.
  const refreshLots = (
    lineId: string | null,
    tracking?: WmsReceiveCountTracking,
  ) => {
    const line = state.lines.find((ln) => ln.id === lineId);
    const namedOverHeld = tracking && (line?.received_quantity ?? 0) > 0;
    if (line?.parts?.length || tracking?.parts || namedOverHeld) {
      void refreshPlans();
    }
  };

  // The last scan the delivery refused, said beside the scan field.
  const [refusal, setRefusal] = useScanRefusal(
    state.lines,
    (line) => line.received_quantity,
  );

  const handleScan = async (
    barcode: string,
    quantity: number,
    tracking?: WmsReceiveTracking,
    confirmSurplus = false,
  ): Promise<WmsReceiveScanResult | null> => {
    setRefusal(null);
    const result = await scan(barcode, quantity, tracking, confirmSurplus);
    if (result?.status === "rejected") invalidateDocument();
    if (result?.status === "carton_code") setCarton(result);
    const again = () => handleScan(barcode, quantity, tracking, true);
    if (surplus.askIf(result, again)) return result;
    const question =
      result &&
      lotQuestionOf(
        result,
        tracking,
        // Sent again as the GTIN alone: the lot and date are now the ones
        // the person confirmed, a cleared one included.
        (asked) =>
          void handleScan(
            result.code ?? barcode,
            quantity,
            asked,
            confirmSurplus,
          ),
      );
    setLotExpiryAsk(question);
    // The product is known already: the phone shows its card while the
    // question about its lot is open.
    if (question) return result;
    if (result?.status === "received") refreshLots(result.line_id, tracking);
    // A refusal is said beside the scan field and stays there; a toast over
    // the title is gone before the worker looks up from the goods. A scan
    // sent again with an answer is not read by that field, so its refusal is
    // a toast. The phone card holds its own sentence and buzz.
    const answered = tracking !== undefined || confirmSurplus;
    const refused = answered ? null : receivingRefusal(t, result, barcode);
    setRefusal(refused);
    if (refused) {
      if (!isPhone) buzzRefusal();
      return result;
    }
    announceScanResult(t, result, barcode);
    return result;
  };

  const handleUndoLine = async (line: WmsReceiveLine) => {
    const undone = await undoLine(line.id);
    // Only when the server undid it: a refused undo answers with its own
    // sentence, and no white toast fires beside the red refusal.
    if (undone)
      toast(t("receiving.toast.undo", { product: line.product_name ?? "" }));
  };

  const handleShortReceiveConfirm = async (
    lineId: string,
    qty: number,
    code: string,
    reason?: string,
    replaceScans?: boolean,
    heldQty?: number,
    tracking?: WmsReceiveCountTracking,
    confirmSurplus = false,
  ): Promise<void> => {
    const result = await confirmShort(
      lineId,
      qty,
      code,
      reason,
      replaceScans,
      heldQty,
      tracking,
      confirmSurplus,
    );
    const again = (asked: typeof tracking, confirmed: boolean) =>
      handleShortReceiveConfirm(
        lineId,
        qty,
        code,
        reason,
        replaceScans,
        heldQty,
        asked,
        confirmed,
      );
    if (!result || surplus.askIf(result, () => again(tracking, true))) return;
    const question = lotQuestionOf(
      result,
      tracking,
      (asked) => void again(asked, confirmSurplus),
    );
    setLotExpiryAsk(question);
    if (question) return;
    setSplitting(null);
    refreshLots(lineId, tracking);
    announceShortReceive(t, result);
  };

  // A receipt opened on the phone is created when its first count is
  // confirmed: the count waits here across the navigation that opens the
  // session, and is recorded once through the same door as any later count.
  const pendingFirstCount = useRef<PendingFirstCount | null | undefined>(
    undefined,
  );
  const pendingShelfAsked = useRef<string | null>(null);
  const pendingActions = useRef({ handleScan, handleShortReceiveConfirm });
  pendingActions.current = { handleScan, handleShortReceiveConfirm };
  // The label and the count go in two requests, and a label the worker reads
  // between them gets the count refused: the phone waits until it has landed.
  const {
    held: firstCountHeld,
    hold: holdForFirstCount,
    release: releaseFirstCount,
    opened: firstCountLanded,
  } = useHold();
  useEffect(() => {
    if (state.phase !== "active" || !state.session) return;
    if (pendingFirstCount.current === undefined) {
      pendingFirstCount.current = takePendingFirstCount(documentId);
      if (pendingFirstCount.current) holdForFirstCount();
    }
    const action = pendingFirstCount.current;
    if (!action) return;
    if (
      action.shelfCode &&
      action.shelfId &&
      state.session.confirmed_shelf_id !== action.shelfId
    ) {
      const askedKey = `${action.lineIndex}:${action.shelfCode}`;
      if (pendingShelfAsked.current !== askedKey) {
        pendingShelfAsked.current = askedKey;
        void pendingActions.current
          .handleScan(action.shelfCode, 1)
          .then((answer) => {
            // Refused or unsent: only the worker's own scan can confirm it.
            if (
              answer?.status !== "shelf_confirmed" ||
              answer.shelf_id !== action.shelfId
            ) {
              releaseFirstCount();
            }
          });
      }
      return;
    }
    const line = state.lines[action.lineIndex];
    if (!line) return releaseFirstCount();
    pendingFirstCount.current = null;
    void pendingActions.current
      .handleShortReceiveConfirm(
        line.id,
        action.quantity,
        action.code,
        action.reason,
        action.replaceScans,
        action.heldQuantity,
        action.tracking,
      )
      .finally(releaseFirstCount);
  }, [
    state.phase,
    state.session,
    state.lines,
    documentId,
    holdForFirstCount,
    releaseFirstCount,
  ]);

  // The whole line in one tap: the number is the document's own expectation,
  // and no discrepancy code travels with it — a full receive carries none.
  const handleFullReceive = (line: WmsReceiveLine) => {
    void handleShortReceiveConfirm(line.id, Number(line.expected_quantity), "");
  };

  const { skipAsk, setSkipAsk, handleSkipLine } = useSkipAsk(skipLine);

  const handleComplete = async () => {
    const closed = await completeSession();
    invalidateDocument();
    // Only when the server closed it. The refusal it answers with — "Cannot
    // complete: 1 lines still pending" — never appears under a green
    // "completed" toast, so the reader sees one true sentence.
    if (closed) toast.success(t("receiving.toast.completed"));
  };

  const handleCancel = putAway(cancelSession, invalidateDocument, () => {
    reset();
    onClose();
  });

  const handleClose = () => {
    // Closing the sheet is not a decision to put anything back: what was
    // received stays on the session, and the next start hands it back —
    // the resume the browser's back arrow always had. Putting things back
    // is the named Cancel button's job.
    invalidateDocument();
    reset();
    onClose();
  };

  if (state.phase === "idle") {
    // mirror of the picking view — surface start failures
    // (e.g. 409 APPROVAL_REQUIRED) instead of a blank view.
    // `errorStatus`, not `error`: the message is what the API said and a 500
    // says nothing worth showing, so it is legitimately absent. Branching on
    // it would put a blank view back exactly where the failure is hardest to
    // explain.
    if (errorStatus !== null) {
      return (
        <ReceivingStartFailure
          error={error}
          errorCode={errorCode}
          errorStatus={errorStatus}
          holderName={heldSession?.holderName ?? null}
          onTakeOver={() => handleHeldSession(takeOverHeldSession)}
          onRelease={() => handleHeldSession(releaseHeldSession)}
          onRetry={startSession}
          onRequestApproval={onRequestApproval}
          onClose={() => onClose()}
        />
      );
    }
    return isLoading ? (
      <div className="flex justify-center py-10">
        <LoadingSpinner />
      </div>
    ) : null;
  }

  // The phone posts the completion by itself, and the server refuses it while
  // a skipped line has no answer: that case gets the summary, below. Once
  // shown, the summary is the phone's ending too. A session the start handed
  // back already finished is the summary left open without its button:
  // showing it again keeps the document open, as the summary promises, and
  // only a completion made on this screen ends the delivery by itself.
  const phoneDone =
    isPhone &&
    !summaryShown &&
    !arrivedCompleted &&
    !state.lines.some((l) => l.status === "skipped");
  if (
    state.phase === "completed" &&
    state.session &&
    (phoneDone || postedOnPhone)
  ) {
    return (
      <WmsReceivingPhoneDone
        documentId={documentId}
        lines={state.lines}
        onPosted={() => setPostedOnPhone(true)}
        // The document is completed by this screen already; closing it
        // books nothing more.
        onClose={() => {
          reset();
          onClose();
        }}
      />
    );
  }

  if (state.phase === "completed" && state.session) {
    // The document was completed elsewhere — by a phone's ending before the
    // window widened, or in another tab. The summary would offer to complete
    // it again and the server would refuse; there is nothing left to post, so
    // the sheet closes without posting.
    if (documentStatus === "COMPLETED") {
      return <CloseStaleReceivingSummary onClose={() => onClose(false)} />;
    }
    return (
      <WmsReceivingSummary
        lines={state.lines}
        onUndoSkip={(line) => void handleUndoLine(line)}
        onAnswerSkip={(line, code) => void confirmShort(line.id, 0, code)}
        isLoading={isLoading}
        error={sessionError}
        // The button completes the document and books the stock; leaving any
        // other way keeps it open, as received, the way picking does.
        onClose={summaryExit(reset, onClose, true)}
        onLeave={summaryExit(reset, onClose, false)}
        // The document behind the summary refreshes as the summary appears,
        // and the phone's automatic ending is off from here on.
        onShown={() => {
          setSummaryShown(true);
          invalidateDocument();
        }}
      />
    );
  }

  if (state.phase === "cancelled") return null;

  return (
    <div className="relative">
      {/* Without the shelves a worker cannot re-aim a line, and an empty list
          would read as "this warehouse has none". */}
      {shelves.tree.isError && (
        <div className="px-4 py-2">
          <InlineQueryError
            error={shelves.tree.error}
            onRetry={() => void shelves.tree.refetch()}
          />
        </div>
      )}
      {isPhone ? (
        <WmsReceivingPhone
          documentId={documentId}
          session={state.session!}
          lines={state.lines}
          isLoading={isLoading || firstCountHeld}
          error={sessionError}
          locations={shelves.choices}
          targetChangePending={shelves.pending}
          onTargetChange={shelves.aim}
          onScan={async (barcode) => {
            await firstCountLanded();
            return pendingActions.current.handleScan(barcode, 1);
          }}
          // The count on the card is the line's total, so a number below
          // what was scanned of it replaces the scans: the worker set it.
          onConfirm={(line, qty, tracking, answer) =>
            handleShortReceiveConfirm(
              line.id,
              qty,
              answer?.code ?? "",
              answer?.reason,
              qty < line.received_quantity,
              undefined,
              tracking,
            )
          }
          onFinishWithoutRest={(keepOpen) =>
            void (keepOpen.size === 0 && nothingCounted(state.lines)
              ? handleCancel(t("receiving.toast.nothing_received"))
              : finishWithoutRest(keepOpen))
          }
          onReportHeld={heldFromCard.open}
          onSplitLots={(line, quantity, tracking) =>
            setSplitting({ line, quantity, tracking })
          }
          onComplete={handleComplete}
          onClose={handleClose}
        />
      ) : (
        <WmsReceivingActive
          session={state.session!}
          lines={state.lines}
          isLoading={isLoading}
          error={sessionError}
          targetChangePending={shelves.pending}
          onTargetChange={shelves.aim}
          refusal={refusal}
          onScan={handleScan}
          onUndoLine={handleUndoLine}
          onFullReceive={handleFullReceive}
          onShortReceive={(line) => requestShortReceive(line.id)}
          onSkipLine={setSkipAsk}
          onComplete={handleComplete}
          onCancel={() => void handleCancel()}
          onClose={handleClose}
        />
      )}

      {lotExpiryAsk && (
        <LotExpiryAskDialog
          ask={lotExpiryAsk}
          isLoading={isLoading}
          serverError={sessionError}
          onCancel={() => setLotExpiryAsk(null)}
        />
      )}

      {splitting && (
        <WmsLotPartsSheet
          line={splitting.line}
          initialQuantity={splitting.quantity}
          initialLot={splitting.tracking}
          isLoading={isLoading}
          serverError={sessionError}
          // Both sheets share one layer: hidden under the question it
          // raised, so cancelling that brings back what was typed.
          hidden={lotExpiryAsk !== null}
          onConfirm={(total, parts) =>
            void handleShortReceiveConfirm(
              splitting.line.id,
              total,
              "",
              undefined,
              true,
              undefined,
              { parts },
            )
          }
          onCancel={() => setSplitting(null)}
        />
      )}

      {carton && (
        <WmsCartonSheet
          // A further carton is other goods: the fields start from its code.
          key={`${carton.code}/${carton.lot_name}/${carton.expiry_date}`}
          carton={carton}
          lines={state.lines}
          onPick={(line, tracking) => {
            setCarton(null);
            heldFromCard.open(line, Number(line.received_quantity), tracking);
          }}
          onCancel={() => setCarton(null)}
        />
      )}

      {surplus.dialog}

      <WmsSkipConfirm
        line={skipAsk}
        title={t("receiving.skip_confirm_title")}
        message={(product) => t("receiving.skip_confirm_message", { product })}
        confirmLabel={t("receiving.line.skipAction")}
        onConfirm={(line) => {
          setSkipAsk(null);
          void handleSkipLine(line.id);
        }}
        onCancel={() => setSkipAsk(null)}
      />

      {heldFromCard.sheetLine && (
        <WmsShortReceiveDialog
          line={heldFromCard.sheetLine}
          initialQuantity={heldFromCard.quantity}
          isLoading={isLoading}
          serverError={sessionError}
          onConfirm={(id, qty, code, reason, replaceScans, heldQty) =>
            void handleShortReceiveConfirm(
              id,
              qty,
              code,
              reason,
              replaceScans,
              heldQty,
              heldFromCard.tracking,
            )
          }
          onCancel={cancelShortReceive}
          hidden={lotExpiryAsk !== null}
        />
      )}
    </div>
  );
}
