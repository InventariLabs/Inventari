import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import { scanLookupError } from "@/module-sdk";
import { documentsReceivingApi } from "../api/documents_receiving";
import type {
  WmsReceiveCountTracking,
  WmsReceiveLine,
  WmsReceiveScanResult,
  WmsReceiveSession,
  WmsReceiveTracking,
} from "../api/documents_receiving";
import { OPEN_SESSION_STATUSES, useWmsSession } from "./useWmsSession";
import type { WmsSessionTransport } from "./useWmsSession";

type WmsReceivingPhase =
  "idle" | "active" | "short_receive" | "completed" | "cancelled";

/**
 * Which action failed last. The view supplies the namespace's sentence: a 5xx
 * says nothing, and an English literal here would reach a Polish screen.
 */
export type WmsReceivingFailureContext =
  "scan" | "short_receive" | "skip" | "undo" | "complete" | "cancel";

interface WmsReceivingState {
  phase: WmsReceivingPhase;
  session: WmsReceiveSession | null;
  lines: WmsReceiveLine[];
  shortReceiveLine: WmsReceiveLine | null;
}

/**
 * A surplus past the over-receipt tolerance is a question, not a refusal (409
 * SURPLUS_NEEDS_CONFIRMATION): nothing was recorded, and the view resends the
 * count with the answer. Null for every other failure.
 */
function surplusQuestionOf(error: unknown): WmsReceiveScanResult | null {
  if (extractApiErrorCode(error) !== "SURPLUS_NEEDS_CONFIRMATION") return null;
  return {
    status: "needs_surplus_confirmation",
    message: extractApiError(error, ""),
    line_id: null,
    product_name: null,
    uom_symbol: null,
    received_quantity: 0,
    expected_quantity: 0,
    session_complete: false,
  };
}

const TRANSPORT: WmsSessionTransport<WmsReceiveSession, WmsReceiveLine> = {
  start: (documentId) => documentsReceivingApi.startWmsReceiving(documentId),
  skip: (documentId, sessionId, lineId) =>
    documentsReceivingApi.wmsReceivingSkip(documentId, sessionId, lineId),
  undo: (documentId, sessionId, lineId) =>
    documentsReceivingApi.wmsReceivingUndo(documentId, sessionId, lineId),
  complete: (documentId, sessionId) =>
    documentsReceivingApi.wmsReceivingComplete(documentId, sessionId),
  cancel: (documentId, sessionId) =>
    documentsReceivingApi.wmsReceivingCancel(documentId, sessionId),
  pause: (documentId, sessionId) =>
    documentsReceivingApi.wmsReceivingPause(documentId, sessionId),
  release: (documentId, sessionId) =>
    documentsReceivingApi.wmsReceivingRelease(documentId, sessionId),
  takeOver: (documentId, sessionId) =>
    documentsReceivingApi.wmsReceivingTakeOver(documentId, sessionId),
  linesOf: (session) => session.lines,
  // Held goods set aside in this session go with the count; what the receipt
  // held before it is read back after an undo.
  clearedLine: (line, status) => ({
    ...line,
    status,
    received_quantity: 0,
    held_quantity: 0,
    discrepancy_code: null,
  }),
  doneStatus: "received",
};

export function useWmsReceiving(documentId: string) {
  const { t } = useTranslation();
  const session = useWmsSession<WmsReceiveSession, WmsReceiveLine>(
    documentId,
    TRANSPORT,
  );
  const { state, setState, setIsLoading, setError, setErrorContext } = session;

  // Not in the shared machine: a receiving scan carries the arrived quantity.
  const scan = useCallback(
    async (
      barcode: string,
      quantity: number,
      tracking?: WmsReceiveTracking,
      // The worker said yes to the surplus a scan was asked about.
      confirmSurplus = false,
    ) => {
      if (state.phase !== "active" || !state.session) return null;
      setIsLoading(true);
      setError(null);
      setErrorContext(null);
      try {
        const result = await documentsReceivingApi.wmsReceivingScan(
          documentId,
          state.session.id,
          { barcode, quantity, ...tracking },
          confirmSurplus,
        );

        if (
          result.status === "shelf_confirmed" ||
          result.status === "wrong_shelf"
        ) {
          // The shelf the server accepted (none once it refuses another), so
          // each row can say whether it is where the worker stands.
          setState((prev) =>
            prev.session
              ? {
                  ...prev,
                  session: {
                    ...prev.session,
                    confirmed_shelf_id:
                      result.status === "shelf_confirmed"
                        ? (result.shelf_id ?? null)
                        : null,
                  },
                }
              : prev,
          );
        }

        if (result.status === "received") {
          // The server says "received" for partial scans too, so only the
          // quantities give the status; a half-delivered line keeps its scan
          // field, "Short receive" and "Skip".
          setState((prev) => {
            const line = prev.lines.find((ln) => ln.id === result.line_id);
            const isFullReceive =
              line !== undefined &&
              result.received_quantity >= line.expected_quantity;
            return {
              phase: result.session_complete ? "completed" : "active",
              session: prev.session,
              lines: prev.lines.map((ln) =>
                ln.id === result.line_id
                  ? {
                      ...ln,
                      status: (isFullReceive
                        ? "received"
                        : "pending") as WmsReceiveLine["status"],
                      received_quantity: result.received_quantity,
                    }
                  : ln,
              ),
              shortLine: null,
            };
          });
        }

        return result;
      } catch (e: unknown) {
        const question = surplusQuestionOf(e);
        if (question) return question;
        setErrorContext("scan");
        // The API's rate-limit text means nothing to a scanner.
        setError(scanLookupError(e, "", t) || null);
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [
      state.phase,
      state.session,
      documentId,
      setState,
      setIsLoading,
      setError,
      setErrorContext,
      t,
    ],
  );

  const confirmShortReceive = useCallback(
    async (
      lineId: string,
      receivedQty: number,
      code?: string,
      reason?: string,
      replaceScans = false,
      heldQuantity?: number,
      tracking?: WmsReceiveCountTracking,
      confirmSurplus = false,
    ): Promise<WmsReceiveScanResult | null> => {
      return session.run("shortfall", async (live) => {
        const result = await documentsReceivingApi
          .wmsReceivingShortReceive(
            documentId,
            live.id,
            lineId,
            receivedQty,
            code,
            reason,
            replaceScans,
            heldQuantity,
            tracking,
            confirmSurplus,
          )
          .catch((e: unknown) => {
            const question = surplusQuestionOf(e);
            if (question) return question;
            throw e;
          });
        // A lot and expiry, a lot date conflict or a surplus is asked first:
        // nothing was recorded, so rows and dialog stay.
        if (
          result.status === "needs_lot_expiry" ||
          result.status === "lot_expiry_conflict" ||
          result.status === "needs_surplus_confirmation"
        )
          return result;
        // Refused because the location was not scanned: nothing recorded.
        if (result.status === "shelf_required") {
          setState({
            phase: "active",
            session: live,
            lines: state.lines,
            shortLine: null,
          });
          return result;
        }
        // The backend answers "short_receive_confirmed" for any quantity, so
        // the status comes from the quantities.
        const line = state.lines.find((ln) => ln.id === lineId);
        const isFullReceive =
          line !== undefined && receivedQty >= line.expected_quantity;
        const lineStatus: WmsReceiveLine["status"] = isFullReceive
          ? "received"
          : "short";
        // Unstated held goods stay, as far as the count reaches, as on the
        // server.
        const held =
          heldQuantity ??
          Math.min(Number(line?.held_quantity ?? 0), receivedQty);
        const heldCode =
          heldQuantity === undefined ? line?.discrepancy_code : code;
        setState({
          phase: result.session_complete ? "completed" : "active",
          session: live,
          lines: state.lines.map((ln) =>
            ln.id === lineId
              ? {
                  ...ln,
                  status: lineStatus,
                  received_quantity: receivedQty,
                  held_quantity: held,
                  // The reason travels with its quantity.
                  discrepancy_code: (held > 0
                    ? (heldCode ?? null)
                    : null) as WmsReceiveLine["discrepancy_code"],
                }
              : ln,
          ),
          shortLine: null,
        });
        // Tell the caller what actually happened so the toast is honest.
        return { ...result, status: lineStatus };
      });
    },
    [session, state.lines, documentId, setState],
  );

  /**
   * Read the session again for the planned shelves, which are computed from the
   * document's lines. Local statuses and counts are kept: a read answered
   * before a just-made count would reset that row to nothing received.
   */
  const refreshPlans = useCallback(async () => {
    if (!state.session) return;
    const sessionId = state.session.id;
    try {
      const live = await documentsReceivingApi.getWmsReceivingSession(
        documentId,
        sessionId,
      );
      setState((prev) => ({
        ...prev,
        lines: live.lines.map((fresh) => {
          const known = prev.lines.find((ln) => ln.id === fresh.id);
          return known
            ? {
                ...fresh,
                status: known.status,
                received_quantity: known.received_quantity,
              }
            : fresh;
        }),
      }));
    } catch {
      // A failed refresh leaves the previous plan on screen.
    }
  }, [documentId, state.session, setState]);

  const { undoLine: undoOnSession } = session;
  /** Undo a line, then read what the receipt itself holds back of it. */
  const undoLine = useCallback(
    async (lineId: string): Promise<boolean> => {
      const undone = await undoOnSession(lineId);
      if (undone) await refreshPlans();
      return undone;
    },
    [undoOnSession, refreshPlans],
  );

  /**
   * "The rest did not come": short-receive every open line (zero included)
   * except `keepOpen`; a skip would record no reason, and the missing quantity
   * stays expected on the order. Rows are re-read even after a refusal halfway,
   * since earlier lines are already closed.
   */
  const finishWithoutRest = useCallback(
    async (keepOpen?: ReadonlySet<string>): Promise<boolean> => {
      const done = await session.run("skip", async (live) => {
        try {
          for (const line of state.lines) {
            if (line.status !== "pending" || keepOpen?.has(line.id)) continue;
            await documentsReceivingApi.wmsReceivingShortReceive(
              documentId,
              live.id,
              line.id,
              line.received_quantity,
            );
          }
        } finally {
          await documentsReceivingApi
            .getWmsReceivingSession(documentId, live.id)
            .then((stored) =>
              setState({
                phase: OPEN_SESSION_STATUSES.has(stored.status)
                  ? "active"
                  : "completed",
                session: stored,
                lines: stored.lines,
                shortLine: null,
              }),
            )
            // An unreadable session leaves the rows as they were; the next
            // action reads it again.
            .catch(() => undefined);
        }
        return true;
      });
      return done === true;
    },
    [session, state.lines, documentId, setState],
  );

  const receivingState: WmsReceivingState = {
    phase: state.phase === "shortfall" ? "short_receive" : state.phase,
    session: state.session,
    lines: state.lines,
    shortReceiveLine: state.shortLine,
  };

  return {
    state: receivingState,
    isLoading: session.isLoading,
    error: session.error,
    errorCode: session.errorCode,
    errorStatus: session.errorStatus,
    startError: session.startError,
    errorLineId: session.errorLineId,
    errorContext: (session.errorContext === "shortfall"
      ? "short_receive"
      : session.errorContext) as WmsReceivingFailureContext | null,
    receivedCount: session.doneCount,
    pendingCount: session.pendingCount,
    totalCount: session.totalCount,
    arrivedCompleted: session.arrivedCompleted,
    startSession: session.startSession,
    scan,
    refreshPlans,
    confirmShortReceive,
    skipLine: session.skipLine,
    finishWithoutRest,
    undoLine,
    completeSession: session.completeSession,
    cancelSession: session.cancelSession,
    heldSession: session.heldSession,
    releaseHeldSession: session.releaseHeldSession,
    takeOverHeldSession: session.takeOverHeldSession,
    requestShortReceive: session.requestShortfall,
    cancelShortReceive: session.cancelShortfall,
    reset: session.reset,
  };
}
