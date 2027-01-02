import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import {
  apiErrorStatus,
  extractApiError,
  extractApiErrorCode,
  extractApiErrorField,
} from "@/lib/errors";
import { useLeftOpenNotice } from "./useLeftOpenNotice";
import { settleTaken } from "../lib/takenTask";

/**
 * The part of a WMS session that picking and receiving share. Each hook keeps
 * its own scan and shortfall confirmation, which differ in arguments and in how
 * the result is read.
 */

const IN_PROGRESS = ["active", "shortfall"] as const;

/** Neutral phase names. Each hook maps `shortfall` onto its own word. */
export type WmsSessionPhase =
  "idle" | "active" | "shortfall" | "completed" | "cancelled";

/**
 * Which action failed last. The view supplies the namespace's sentence: a 5xx
 * says nothing, and an English literal here would reach a Polish screen.
 */
export type WmsSessionFailureContext =
  "scan" | "shortfall" | "skip" | "undo" | "complete" | "cancel";

/** The least a line has to be for the shared actions to work on it. */
export interface WmsSessionLine {
  id: string;
  status: string;
  expected_quantity: number;
}

export interface WmsSessionState<TSession, TLine> {
  phase: WmsSessionPhase;
  session: TSession | null;
  lines: TLine[];
  shortLine: TLine | null;
}

/** The least a session has to be for the shared actions to address it. */
export interface WmsSessionIdentity {
  id: string;
  status: string;
}

/** The statuses a session is still being scanned in. */
export const OPEN_SESSION_STATUSES = new Set(["active", "paused"]);

/** The endpoints and the two line edits that differ only in field name. */
export interface WmsSessionTransport<TSession, TLine> {
  start(documentId: string): Promise<TSession>;
  skip(documentId: string, sessionId: string, lineId: string): Promise<unknown>;
  undo(documentId: string, sessionId: string, lineId: string): Promise<unknown>;
  complete(documentId: string, sessionId: string): Promise<unknown>;
  cancel(documentId: string, sessionId: string): Promise<unknown>;
  /** Lets go of the caller's own session, keeping its scans. */
  pause(documentId: string, sessionId: string): Promise<unknown>;
  /** Puts a session someone else holds back, discarding its scans. */
  release(documentId: string, sessionId: string): Promise<unknown>;
  /** Moves an open session, with its scans, to the caller. */
  takeOver(documentId: string, sessionId: string): Promise<unknown>;
  linesOf(session: TSession): TLine[];
  /** The line with nothing counted against it yet, skipped or back to pending. */
  clearedLine(line: TLine, status: "pending" | "skipped"): TLine;
  /** What this side calls a line that is fully done: picked, or received. */
  doneStatus: string;
  /** Whether the session goes on after its last line is answered. */
  awaitsMore?(session: TSession, lines: TLine[]): boolean;
}

export function useWmsSession<
  TSession extends WmsSessionIdentity,
  TLine extends WmsSessionLine,
>(documentId: string, transport: WmsSessionTransport<TSession, TLine>) {
  const [state, setState] = useState<WmsSessionState<TSession, TLine>>({
    phase: "idle",
    session: null,
    lines: [],
    shortLine: null,
  });
  // Leaving the screen pauses an open session: scans stay and anyone may
  // complete or continue the document. Not awaited; an unpaused session is
  // released by its idle time. The id outlives `reset`, which the sheet's close
  // calls first. Documents (the To do list included) are refetched after the
  // pause lands: the close's own refresh runs before it and still reads the
  // session as active.
  const queryClient = useQueryClient();
  const lastSessionId = useRef<string | null>(null);
  useEffect(() => {
    if (state.session) lastSessionId.current = state.session.id;
  }, [state.session]);
  const pauseOnLeave = useCallback(() => {
    const sessionId = lastSessionId.current;
    if (!sessionId) return;
    void transport
      .pause(documentId, sessionId)
      .then(() =>
        queryClient.invalidateQueries({ queryKey: queryKeys.documents.all }),
      )
      .catch(() => {});
  }, [documentId, transport, queryClient]);
  const disarmLeftOpenNotice = useLeftOpenNotice(
    state.phase,
    IN_PROGRESS,
    pauseOnLeave,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  // Only the status tells a refusal from a malfunction, and only one of them is
  // worth a retry.
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorContext, setErrorContext] =
    useState<WmsSessionFailureContext | null>(null);
  // The failed action's line, so the message under the list can name it.
  const [errorLineId, setErrorLineId] = useState<string | null>(null);
  // The raw start failure: some refusals carry context the sentence drops, such
  // as the held session's id.
  const [startError, setStartError] = useState<unknown>(null);
  // The start returned an already finished session whose summary was left, so
  // the screen opens on that summary, not on the automatic ending. Any action
  // clears it.
  const [arrivedCompleted, setArrivedCompleted] = useState(false);

  /**
   * Run one action against the live session. Returns `null` with no session or
   * on failure, recording the action and the API's sentence (a translated
   * business rule for a 4xx, nothing for a 5xx).
   */
  const run = useCallback(
    async <T>(
      context: WmsSessionFailureContext,
      action: (session: TSession) => Promise<T>,
      lineId: string | null = null,
    ): Promise<T | null> => {
      if (!state.session) return null;
      setArrivedCompleted(false);
      setIsLoading(true);
      setError(null);
      setErrorContext(null);
      try {
        return await action(state.session);
      } catch (e: unknown) {
        setErrorContext(context);
        setErrorLineId(lineId);
        setError(extractApiError(e, "") || null);
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [state.session],
  );

  const startSession = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    setErrorCode(null);
    setErrorStatus(null);
    setErrorContext(null);
    setStartError(null);
    try {
      const session = await transport.start(documentId);
      settleTaken(documentId, true);
      // A finished session comes back when its summary was left without
      // completing: open on the summary, whose close completes the document.
      const open = OPEN_SESSION_STATUSES.has(session.status);
      setArrivedCompleted(!open);
      setState({
        phase: open ? "active" : "completed",
        session,
        lines: transport.linesOf(session),
        shortLine: null,
      });
    } catch (e: unknown) {
      settleTaken(documentId, false);
      setStartError(e);
      setErrorCode(extractApiErrorCode(e));
      setErrorStatus(apiErrorStatus(e));
      setError(extractApiError(e, "") || null);
    } finally {
      setIsLoading(false);
    }
  }, [documentId, transport]);

  /**
   * Skip a line. Returns whether the server did: it refuses when a package
   * already holds the goods, and the view announces only what happened.
   */
  const skipLine = useCallback(
    async (lineId: string): Promise<boolean> => {
      const done = await run(
        "skip",
        async (session) => {
          await transport.skip(documentId, session.id, lineId);
          const updated = state.lines.map((ln) =>
            ln.id === lineId ? transport.clearedLine(ln, "skipped") : ln,
          );
          const allResolved =
            updated.every((ln) => ln.status !== "pending") &&
            !transport.awaitsMore?.(session, updated);
          setState({
            phase: allResolved ? "completed" : "active",
            session,
            lines: updated,
            shortLine: null,
          });
          return true;
        },
        lineId,
      );
      return done === true;
    },
    [run, state.lines, documentId, transport],
  );

  /**
   * Undo a line's recording. Returns whether the server did: a refused undo (a
   * package holds the goods, another tab closed the session) must not be
   * announced.
   */
  const undoLine = useCallback(
    async (lineId: string): Promise<boolean> => {
      const done = await run("undo", async (session) => {
        await transport.undo(documentId, session.id, lineId);
        setState({
          phase: "active",
          session,
          lines: state.lines.map((ln) =>
            ln.id === lineId ? transport.clearedLine(ln, "pending") : ln,
          ),
          shortLine: null,
        });
        return true;
      });
      return done === true;
    },
    [run, state.lines, documentId, transport],
  );

  /**
   * Returns whether the server closed the session, so no success toast fires
   * next to a refusal.
   */
  const completeSession = useCallback(async (): Promise<boolean> => {
    const done = await run("complete", async (session) => {
      await transport.complete(documentId, session.id);
      setState((prev) => ({ ...prev, phase: "completed", shortLine: null }));
      return true;
    });
    return done === true;
  }, [run, documentId, transport]);

  /**
   * Returns whether the server cancelled the session. A refused one stays open,
   * so the view keeps the sheet and the refusal on screen.
   */
  const cancelSession = useCallback(async (): Promise<boolean> => {
    const done = await run("cancel", async (session) => {
      await transport.cancel(documentId, session.id);
      disarmLeftOpenNotice();
      setState((prev) => ({ ...prev, phase: "cancelled", shortLine: null }));
      return true;
    });
    return done === true;
  }, [run, documentId, transport, disarmLeftOpenNotice]);

  const requestShortfall = useCallback(
    (lineId: string) => {
      const line = state.lines.find((ln) => ln.id === lineId);
      if (!line) return;
      setState({ ...state, phase: "shortfall", shortLine: line });
    },
    [state],
  );

  // Drop the failure with the attempt it was about.
  const cancelShortfall = useCallback(() => {
    setState({ ...state, phase: "active", shortLine: null });
    setError(null);
    setErrorContext(null);
  }, [state]);

  const reset = useCallback(() => {
    setState({ phase: "idle", session: null, lines: [], shortLine: null });
    setArrivedCompleted(false);
    setError(null);
    setErrorCode(null);
    setErrorStatus(null);
    setErrorContext(null);
    setStartError(null);
  }, []);

  // A short line counts as resolved.
  const doneCount = state.lines.filter(
    (ln) => ln.status === transport.doneStatus || ln.status === "short",
  ).length;
  const pendingCount = state.lines.filter(
    (ln) => ln.status === "pending",
  ).length;

  /**
   * The held session behind a SESSION_HELD_BY_OTHER_USER or _BY_YOU refusal.
   * Its document may not be the first of a multi-document start. `own` offers
   * continuing rather than taking over. Null for other failures or a refusal
   * without the detail envelope.
   */
  const heldSessionId =
    (errorCode === "SESSION_HELD_BY_OTHER_USER" ||
      errorCode === "SESSION_HELD_BY_YOU") &&
    startError !== null
      ? extractApiErrorField(startError, "held_session_id")
      : null;
  const heldSession = useMemo(
    () =>
      heldSessionId !== null && startError !== null
        ? {
            id: heldSessionId,
            holderName: extractApiErrorField(startError, "held_by") ?? "",
            documentId:
              extractApiErrorField(startError, "held_document_id") ??
              documentId,
            own: errorCode === "SESSION_HELD_BY_YOU",
          }
        : null,
    [heldSessionId, startError, errorCode, documentId],
  );

  /**
   * Release the held session. Resolves null, or the error: the view words it.
   */
  const releaseHeldSession = useCallback(async (): Promise<unknown | null> => {
    if (heldSession === null) return null;
    try {
      await transport.release(heldSession.documentId, heldSession.id);
      return null;
    } catch (e) {
      return e;
    }
  }, [heldSession, transport]);

  /**
   * Take the held session over with its scans; the caller then starts and gets
   * it as its own. Resolves null, or the error.
   */
  const takeOverHeldSession = useCallback(async (): Promise<unknown | null> => {
    if (heldSession === null) return null;
    try {
      await transport.takeOver(heldSession.documentId, heldSession.id);
      return null;
    } catch (e) {
      return e;
    }
  }, [heldSession, transport]);

  return {
    state,
    setState,
    run,
    isLoading,
    setIsLoading,
    error,
    setError,
    errorCode,
    errorStatus,
    errorContext,
    errorLineId,
    setErrorContext,
    startError,
    heldSession,
    releaseHeldSession,
    takeOverHeldSession,
    doneCount,
    pendingCount,
    totalCount: state.lines.length,
    arrivedCompleted,
    startSession,
    skipLine,
    undoLine,
    completeSession,
    cancelSession,
    requestShortfall,
    cancelShortfall,
    reset,
  };
}
