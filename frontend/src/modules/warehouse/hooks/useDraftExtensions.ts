import { useCallback, useMemo, useRef } from "react";
import type { RegisterBeforeSubmit } from "@/lib/moduleRegistry";

/**
 * Callbacks other modules registered on Receive or Issue, run just before the
 * screen saves or posts. The document does not exist until then, so a module
 * saves its fields to its own API here and its pre-post check reads them back.
 */
export function useDraftExtensions() {
  const callbacks = useRef(new Set<() => void | Promise<void>>());

  const registerBeforeSubmit = useCallback<RegisterBeforeSubmit>((callback) => {
    callbacks.current.add(callback);
    return () => {
      callbacks.current.delete(callback);
    };
  }, []);

  const hasCallbacks = useCallback(() => callbacks.current.size > 0, []);

  /** In registration order; the first to throw stops the rest and the send. */
  const runBeforeSubmit = useCallback(async () => {
    for (const callback of [...callbacks.current]) await callback();
  }, []);

  return useMemo(
    () => ({ registerBeforeSubmit, hasCallbacks, runBeforeSubmit }),
    [registerBeforeSubmit, hasCallbacks, runBeforeSubmit],
  );
}
