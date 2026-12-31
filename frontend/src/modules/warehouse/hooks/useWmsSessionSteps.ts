import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** What a picking and a receiving session both offer. */
interface Session {
  phase: string;
  startSession: () => unknown;
  completeSession: () => Promise<boolean>;
  cancelSession: () => Promise<boolean>;
  skipLine: (lineId: string) => Promise<boolean>;
  undoLine: (lineId: string) => Promise<boolean>;
  reset: () => void;
}

/**
 * The steps a session sheet takes on the floor, the same for picking and
 * receiving. Each toast waits for the server's yes, so a refusal never appears
 * under a green "done".
 */
export function useWmsSessionSteps<
  Line extends { id: string; product_name?: string | null },
>(
  session: Session,
  screen: {
    /** Reads again the documents the session changes. */
    refresh: () => void;
    onClose: () => void;
  },
  said: {
    completed: string;
    skipped: string;
    undone: (product: string) => string;
  },
) {
  const {
    phase,
    startSession,
    completeSession,
    cancelSession,
    skipLine,
    undoLine,
    reset,
  } = session;

  // React StrictMode runs the mount effect twice in dev, and a second start
  // fails with "session already exists".
  const startedRef = useRef(false);
  useEffect(() => {
    if (phase === "idle" && !startedRef.current) {
      startedRef.current = true;
      startSession();
    }
  }, [phase, startSession]);

  // A skip leaves the line undone and is one tap from the row, so it asks
  // first. It asks no reason: the server keeps none for a skip, and the line
  // stays on the list with an Undo.
  const [skipAsk, setSkipAsk] = useState<Line | null>(null);

  const complete = async () => {
    const closed = await completeSession();
    screen.refresh();
    if (closed) toast.success(said.completed);
  };

  /** *why* is a sentence for a cancel the reader did not ask for by name. */
  const cancel = async (why?: string) => {
    const cancelled = await cancelSession();
    screen.refresh();
    // A refused cancel leaves the session open server-side: keep the sheet and
    // the refusal, as reset() would wipe both.
    if (!cancelled) return;
    if (why) toast(why);
    reset();
    screen.onClose();
  };

  const close = () => {
    // Closing the sheet puts nothing back: what was counted stays on the
    // session and the next start hands it back. Putting things back is the
    // Cancel button's job.
    screen.refresh();
    reset();
    screen.onClose();
  };

  const undo = async (line: Line) => {
    const undone = await undoLine(line.id);
    if (undone) toast(said.undone(line.product_name ?? ""));
  };

  const skip = {
    line: skipAsk,
    ask: setSkipAsk,
    confirm: (line: Line) => {
      setSkipAsk(null);
      void skipLine(line.id).then((skipped) => {
        if (skipped) toast(said.skipped);
      });
    },
    dismiss: () => setSkipAsk(null),
  };

  return { complete, cancel, close, undo, skip };
}
