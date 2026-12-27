import { useCallback, useEffect } from "react";

/**
 * Every way out of a form goes through `requestLeave`: when `isDirty`, the destination
 * goes to `hold`, which asks, instead of being followed; Escape too. A module slot
 * inside the form is handed `requestLeave`, since it cannot know what the form holds.
 */
export function useLeaveGuard(
  isDirty: boolean,
  onClose: () => void,
  hold: (go: () => void) => void,
) {
  const requestLeave = useCallback(
    (go: () => void) => (isDirty ? hold(go) : go()),
    [isDirty, hold],
  );

  const requestClose = useCallback(
    () => requestLeave(onClose),
    [requestLeave, onClose],
  );

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      // A sheet or a list opened over the form marks the press as its own.
      if (e.key === "Escape" && !e.defaultPrevented) requestClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [requestClose]);

  return { requestLeave, requestClose };
}
