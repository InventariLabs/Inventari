import { useCallback, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { hasOverlayOpen } from "@/components/ui/overlayStack";

/**
 * On the first entry of the history, a page loaded by its address, the
 * browser's back button leaves the application, open sheet and all. A sheet or
 * dialog open there gets a second entry of the same page to be closed from:
 * same index and same key, so the router sees one entry.
 *
 * Call the result on every POP. It answers whether the step stayed on one
 * index, which the router cannot block (it would answer with `go(0)`, a
 * reload), and there it does the guard's work itself: `close` the sheet on the
 * page again, or go on back when nothing is open any more.
 */
export function useSheetEntry(): (close: () => void) => boolean {
  const location = useLocation();
  /** The index of the entry the screen on show belongs to. */
  const here = useRef<unknown>(undefined);
  const returning = useRef(false);

  useEffect(() => {
    here.current = window.history.state?.idx;
  }, [location]);

  useEffect(() => {
    const add = () => {
      const entry = window.history.state;
      if (returning.current || entry?.idx !== 0 || entry.sheetEntry) return;
      if (!hasOverlayOpen()) return;
      window.history.replaceState({ ...entry, underSheet: true }, "");
      window.history.pushState(
        { ...entry, underSheet: false, sheetEntry: true },
        "",
      );
    };
    add();
    const observer = new MutationObserver(add);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return useCallback((close: () => void) => {
    const entry = window.history.state;
    if (typeof entry?.idx !== "number" || entry.idx !== here.current) {
      return false;
    }
    if (!entry.underSheet) return true;
    if (!hasOverlayOpen()) {
      window.history.back();
      return true;
    }
    returning.current = true;
    window.addEventListener(
      "popstate",
      () => {
        returning.current = false;
        close();
      },
      { once: true },
    );
    window.history.forward();
    return true;
  }, []);
}
