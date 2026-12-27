import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * Open state of a document-page window an address hash can open. Closing it
 * takes its own hash off the address in place, so the link works again and a
 * reload or back does not reopen it; another hash stays. The setter keeps its
 * identity and leaves the address alone once the page is gone: a save may
 * answer late.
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
