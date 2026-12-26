import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * Whether one of the document page's windows is open, for a window an address
 * hash can open (see `useDocumentDetailHashOpen`).
 *
 * Closing it also takes its own hash off the address, in place: a link to the
 * same hash works again, and neither reloading nor going back reopens a window
 * the reader has closed. Another hash, such as the packing step's, is left
 * alone.
 *
 * The setter keeps its identity, and does not touch the address once the page
 * is gone: a save may answer after the reader has moved on.
 */
export function useHashWindow(hash: string) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const shown = useRef<{
    location: typeof location;
    navigate: typeof navigate;
  } | null>(null);
  useLayoutEffect(() => {
    shown.current = { location, navigate };
    return () => {
      shown.current = null;
    };
  }, [location, navigate]);

  const setWindow = useCallback(
    (next: boolean) => {
      setOpen(next);
      const page = shown.current;
      if (next || page?.location.hash !== hash) return;
      const { pathname, search, state } = page.location;
      void page.navigate({ pathname, search }, { replace: true, state });
    },
    [hash],
  );
  return [open, setWindow] as const;
}
