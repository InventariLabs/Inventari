import { useCallback, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { hasOverlayOpen } from "@/components/ui/overlayStack";

/**
 * On the first history entry (a page loaded by address), back would leave the
 * app, so an open sheet gets a second entry with the same index and key. Call the
 * result on every POP: it answers whether the step stayed on one index, which the
 * router cannot block (it would `go(0)`, a reload), and then `close`s the sheet
 * again or goes on back.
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
