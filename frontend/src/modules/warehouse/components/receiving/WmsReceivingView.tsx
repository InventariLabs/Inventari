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
import { useWmsSessionSteps } from "@/modules/warehouse/hooks/useWmsSessionSteps";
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

const PHONE_QUERY = "(max-width: 639px)";

interface Props {
  documentId: string;
  /**
   * The document's status behind the sheet: over one somebody already
   * completed, a stale summary closes instead of offering a second completion.
   */
  documentStatus?: string;
  onClose: (completed?: boolean) => void;
  /** The approval engine blocked the session start. */
  onRequestApproval?: () => void | Promise<void>;
}

/**
 * The toast for the short-receive dialog's answer. Success is claimed only for
 * a quantity the server accepted, and a full receive through this dialog says
 * "received", not "short receive confirmed".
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

/**
 * A question the server asked before it would book a quantity, and the call to send again with the
 * answer.
 */
interface LotExpiryAsk {
  productName: string | null;
  /**
   * Set when the lot is on record with another date: which one is right.
   * Without it the question is what the lot and date are.
   */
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
 * Whether a count adds goods to a line in several lots without saying which of
 * them they are: the server would give them to the lot booked last.
 */
function addsToUnnamedLot(
  line: WmsReceiveLine,
  quantity: number,
  tracking: WmsReceiveCountTracking | undefined,
): boolean {
  return (
    (line.parts?.length ?? 0) > 1 &&
    quantity > line.received_quantity &&
    !tracking?.batch_number &&
    !tracking?.expiry_date &&
    !tracking?.parts
  );
}

/** A count being shared out between the lots of its line. */
interface Splitting {
  line: WmsReceiveLine;
  quantity: number;
  tracking?: WmsReceiveTracking;
  /** Opened to ask which lot the added goods are of. */
  asked?: boolean;
  /** Why the count was short, and what of it was held back. */
  code?: string;
  reason?: string;
  held?: number;
}

/**
 * Opens the short-receive sheet from the phone's card, starting from the count
 * set there instead of the scans.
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
 * The line the short-receive sheet is open for. While the expiry question it
 * raised is open the sheet is hidden, not unmounted: its resend holds the typed
 * quantity, and Cancel on the question brings the sheet back with that draft.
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
 * What a failed action says when the API offered no sentence of its own, as
 * after a 5xx. Each key is spelled out so the i18n gate reads the call sites.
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

/**
 * The sentence for a failed action the API said nothing about, naming its line
 * when there was one.
 */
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
 * What stopped a start, and the ways out that failure offers: take over or
 * release a held session, ask for an approval, or try again.
 */
function ReceivingStartFailure({
  error,
  errorCode,
  errorStatus,
  held,
  onTakeOver,
  onRelease,
  onRetry,
  onRequestApproval,
  onClose,
}: {
  error: string | null;
  errorCode: string | null;
  errorStatus: number;
  /** The session that holds the document, when that is why the start failed. */
  held: { id: string; documentId: string; holderName: string } | null;
  onTakeOver: () => Promise<void>;
  onRelease: () => Promise<unknown>;
  onRetry: () => void;
  onRequestApproval?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const isApprovalRequired = errorCode === "APPROVAL_REQUIRED";
  const refused = errorStatus === 403;
  const holderName = held?.holderName ?? null;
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
              : // The API's own translated sentence when it gave one
                // (a 4xx), else the generic line (a 500).
                (error ?? t("receiving.error.start_failed"))
      }
      dialogLabel={t("receiving.title")}
      // A plain close: only the sheet's own Cancel button cancels.
      closeLabel={t("receiving.close")}
      onClose={onClose}
      refused={refused || holderName !== null}
      heldSession={
        held === null
          ? undefined
          : {
              id: held.id,
              documentId: held.documentId,
              owner: held.holderName,
              onTakeOver,
              onRelease,
            }
      }
      // Only the server's own failure can pass on a second try; a refusal
      // repeats itself.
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
 * The shelves the lines name, and the call that aims a line at another: the
 * same endpoint and planner the office page uses, so both screens answer "where
 * does this go" alike. Only the places the lines already name are read here, by
 * id. *onAimed* refreshes the session read, because the plan the rows show is
 * computed on the document's lines, not stored on theirs.
 */
function useFloorShelves(
  documentId: string,
  lines: WmsReceiveLine[],
  onAimed: () => void,
) {
  const { t } = useTranslation("warehouse");
  const locations = useLineLocations(lines);
  const setLineTarget = useSetLineTarget();
  // Resolves whether the shelf was named: the phone names its offer before the
  // count, and stops when refused. The reason is said here, as `mutateAsync`
  // gets no toast from the mutation factory.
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
 * A summary still on screen over a document somebody already completed: the
 * sheet closes instead of offering a completion the server would refuse.
 */
function CloseStaleReceivingSummary({ onClose }: { onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    close.current();
  }, []);
  return null;
}

/**
 * One way out of the summary: its button books, every other door only keeps the
 * document open.
 */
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
 * "The rest did not come" with nothing counted on any line: there is nothing to
 * post. The session is put away as Cancel does, the receipt stays open for the
 * goods still owed, and the reader is told so, instead of "Received 0 lines"
 * over a completed, empty receipt.
 */
function nothingCounted(lines: WmsReceiveLine[]): boolean {
  return !lines.some((line) => line.received_quantity > 0);
}

/**
 * Whether the phone ends the delivery by itself. A skipped line with no answer
 * gets the summary, as the server refuses the completion, and once shown it is
 * the phone's ending too. A session the start handed back already finished is a
 * summary left without its button, so it is shown again and the document stays
 * open: only a completion made on this screen ends the delivery by itself.
 */
function phoneEndsDelivery(
  isPhone: boolean,
  summaryShown: boolean,
  arrivedCompleted: boolean,
  lines: WmsReceiveLine[],
): boolean {
  return (
    isPhone &&
    !summaryShown &&
    !arrivedCompleted &&
    !lines.some((line) => line.status === "skipped")
  );
}

/**
 * A gate the screen holds shut itself: `opened` resolves at once unless `hold`
 * was called and `release` not yet.
 */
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
  // document: answering a skipped line does not say that the stock is booked.
  // The phone ends by itself only a delivery that never showed a summary.
  const [summaryShown, setSummaryShown] = useState(false);
  // Once the phone's ending has posted the document, a window widened
  // afterwards must not bring back a summary whose button would complete it
  // again.
  const [postedOnPhone, setPostedOnPhone] = useState(false);
  useEffect(() => {
    if (state.phase !== "completed") {
      setSummaryShown(false);
      setPostedOnPhone(false);
    }
  }, [state.phase]);

  const sessionError =
    error ?? sessionFailure(t, errorContext, state.lines, errorLineId);

  // A session changes the received counts of the document behind the sheet.
  const invalidateDocument = () => {
    queryClient.invalidateQueries({
      queryKey: queryKeys.documents.detail(documentId),
    });
  };

  // The two ways past someone else's session on the document: take it over with
  // the scans already made, or put the holder's scans back. The reader's own
  // session starts next.
  const handleHeldSession = async (
    act: () => Promise<unknown>,
    fallback = t("receiving.error.start_failed"),
  ) => {
    const failure = await act();
    if (failure !== null) {
      toast.error(extractApiError(failure, fallback));
      return;
    }
    invalidateDocument();
    startSession();
  };

  const shelves = useFloorShelves(documentId, state.lines, () => {
    invalidateDocument();
    void refreshPlans();
  });

  const steps = useWmsSessionSteps<WmsReceiveLine>(
    {
      phase: state.phase,
      startSession,
      completeSession,
      cancelSession,
      skipLine,
      undoLine,
      reset,
    },
    { refresh: invalidateDocument, onClose: () => onClose() },
    {
      completed: t("receiving.toast.completed"),
      skipped: t("receiving.toast.skipped"),
      undone: (product) => t("receiving.toast.undo", { product }),
    },
  );

  // A booking the server answered with a question about the lot and date on the
  // pack. A scan, "Receive full amount" and the short-receive sheet can each
  // raise it, so the ask holds the call to send again rather than a barcode.
  const [lotExpiryAsk, setLotExpiryAsk] = useState<LotExpiryAsk | null>(null);
  // A count past the over-receipt tolerance, asked of a worker who may receive
  // over it. The same call goes again with the answer.
  const surplus = useSurplusQuestion();

  const heldFromCard = useHeldFromCard(requestShortReceive, state);
  // A carton's code, waiting for the person to say which line it is of.
  const [carton, setCarton] = useState<WmsReceiveScanResult | null>(null);
  // The line whose count is being shared out between lots, from the phone.
  const [splitting, setSplitting] = useState<Splitting | null>(null);

  // Which lot and date a line holds is read from the server: the rows here only
  // keep counts. Until they are read the phone's card would show the old ones,
  // so its buttons wait. A scanned line stays open, so what the scan named is
  // read at once; a confirmed count closes its line, which the card then leaves.
  const [readingLots, setReadingLots] = useState(0);
  const refreshLots = (
    lineId: string | null,
    tracking?: WmsReceiveCountTracking,
    scanned = false,
  ) => {
    const line = state.lines.find((ln) => ln.id === lineId);
    const named = scanned
      ? tracking?.batch_number || tracking?.expiry_date
      : tracking && (line?.received_quantity ?? 0) > 0;
    if (!line?.parts?.length && !tracking?.parts && !named) return;
    setReadingLots((count) => count + 1);
    void refreshPlans().finally(() => setReadingLots((count) => count - 1));
  };

  // The last refused scan, said beside the scan field.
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
        // Sent again as the GTIN alone: the lot and date are now the ones the
        // person confirmed, a cleared one included.
        (asked) =>
          void handleScan(
            result.code ?? barcode,
            quantity,
            asked,
            confirmSurplus,
          ),
      );
    // A failed request answers nothing: the question it was sent from stays, with
    // what was typed in it.
    if (result) setLotExpiryAsk(question);
    // The product is known already: the phone shows its card while the question
    // about its lot is open.
    if (question) return result;
    if (result?.status === "received") {
      refreshLots(result.line_id, tracking, true);
    }
    // A refusal stays beside the scan field, as a toast is gone before the
    // worker looks up from the goods. A scan sent again with an answer is not
    // read by that field, so its refusal is a toast. The phone card holds its
    // own sentence and buzz.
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
    const line = state.lines.find((ln) => ln.id === lineId);
    if (line && addsToUnnamedLot(line, qty, tracking)) {
      setSplitting({
        line,
        quantity: qty,
        asked: true,
        code,
        reason,
        held: heldQty,
      });
      return;
    }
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

  // A receipt opened on the phone is created when its first count is confirmed:
  // the count waits here across the navigation that opens the session, and is
  // recorded once through the same door as any later count.
  const pendingFirstCount = useRef<PendingFirstCount | null | undefined>(
    undefined,
  );
  const pendingShelfAsked = useRef<string | null>(null);
  const pendingActions = useRef({ handleScan, handleShortReceiveConfirm });
  pendingActions.current = { handleScan, handleShortReceiveConfirm };
  // The label and the count go in two requests, and a label the worker reads
  // between them gets the count refused: the phone waits until the count has
  // landed.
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

  // The whole line in one tap: the number the document expects, with no
  // discrepancy code.
  const handleFullReceive = (line: WmsReceiveLine) => {
    void handleShortReceiveConfirm(line.id, Number(line.expected_quantity), "");
  };

  const handleClose = () => {
    // Closing the sheet puts nothing back: what was received stays on the
    // session and the next start hands it back. Putting things back is the
    // Cancel button's job.
    invalidateDocument();
    reset();
    onClose();
  };

  if (state.phase === "idle") {
    // A failed start (a 409 APPROVAL_REQUIRED, say) leaves the phase "idle".
    // Branch on `errorStatus`, not `error`: a 500 carries no message worth
    // showing, and testing the message would leave a blank view.
    if (errorStatus !== null) {
      return (
        <ReceivingStartFailure
          error={error}
          errorCode={errorCode}
          errorStatus={errorStatus}
          held={heldSession}
          onTakeOver={() => handleHeldSession(takeOverHeldSession)}
          onRelease={() =>
            handleHeldSession(releaseHeldSession, t("scanSession.closeFailed"))
          }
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

  const phoneDone = phoneEndsDelivery(
    isPhone,
    summaryShown,
    arrivedCompleted,
    state.lines,
  );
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
        // This screen has completed the document already; closing books nothing
        // more.
        onClose={() => {
          reset();
          onClose();
        }}
      />
    );
  }

  if (state.phase === "completed" && state.session) {
    // The document was completed elsewhere, by a phone's ending before the
    // window widened or in another tab. The server would refuse a second
    // completion, so the sheet closes without posting.
    if (documentStatus === "COMPLETED") {
      return <CloseStaleReceivingSummary onClose={() => onClose(false)} />;
    }
    return (
      <WmsReceivingSummary
        lines={state.lines}
        onUndoSkip={(line) => void steps.undo(line)}
        onAnswerSkip={(line, code) => void confirmShort(line.id, 0, code)}
        isLoading={isLoading}
        error={sessionError}
        // Only the button completes the document and books the stock; leaving
        // any other way keeps it open, as received.
        onClose={summaryExit(reset, onClose, true)}
        onLeave={summaryExit(reset, onClose, false)}
        // The document behind the summary refreshes as the summary appears, and
        // the phone's automatic ending is off from here on.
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
          isLoading={isLoading || firstCountHeld || readingLots > 0}
          error={sessionError}
          locations={shelves.choices}
          targetChangePending={shelves.pending}
          onTargetChange={shelves.aim}
          onScan={async (barcode) => {
            await firstCountLanded();
            return pendingActions.current.handleScan(barcode, 1);
          }}
          // The count on the card is the line's total, so a number below what
          // was scanned of it replaces the scans.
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
              ? steps.cancel(t("receiving.toast.nothing_received"))
              : finishWithoutRest(keepOpen))
          }
          onReportHeld={heldFromCard.open}
          onSplitLots={(line, quantity, tracking) =>
            setSplitting({ line, quantity, tracking })
          }
          onComplete={steps.complete}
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
          onUndoLine={steps.undo}
          onFullReceive={handleFullReceive}
          onShortReceive={(line) => requestShortReceive(line.id)}
          onSkipLine={steps.skip.ask}
          onComplete={steps.complete}
          onCancel={() => void steps.cancel()}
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
          asked={splitting.asked}
          isLoading={isLoading}
          serverError={sessionError}
          // Both sheets share one layer: hidden under the question it raised,
          // so cancelling that brings back what was typed.
          hidden={lotExpiryAsk !== null}
          onConfirm={(total, parts) => {
            // A reason for a short count says nothing once the count is whole.
            const short = total < splitting.line.expected_quantity;
            void handleShortReceiveConfirm(
              splitting.line.id,
              total,
              short ? (splitting.code ?? "") : "",
              short ? splitting.reason : undefined,
              true,
              splitting.held,
              { parts },
            );
          }}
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
        line={steps.skip.line}
        title={t("receiving.skip_confirm_title")}
        scanned={(line) => line.received_quantity}
        message={(values) => t("receiving.skip_confirm_message", values)}
        confirmLabel={t("receiving.line.skipAction")}
        onConfirm={steps.skip.confirm}
        onCancel={steps.skip.dismiss}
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
          hidden={lotExpiryAsk !== null || splitting !== null}
        />
      )}
    </div>
  );
}
