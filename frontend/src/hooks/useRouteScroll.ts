import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

const STORAGE_KEY = "inventari.scroll";
const KEPT_ENTRIES = 60;
// About two seconds at 60 fps: long enough for a list to fetch and paint,
// short enough not to fight a reader who has long since moved on.
const RESTORE_FRAMES = 120;
// Frames of stable height, with the position in reach, before it counts as
// restored (~160 ms): the header of the screen just left lingers for a frame or
// two and its replacement shifts the view.
const SETTLED_FRAMES = 10;

type Positions = Record<string, number>;

function readPositions(): Positions {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as Positions;
  } catch {
    return {};
  }
}

function remember(entry: string, y: number) {
  try {
    const positions = readPositions();
    delete positions[entry];
    positions[entry] = Math.round(y);
    const kept = Object.entries(positions).slice(-KEPT_ENTRIES);
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(kept)),
    );
  } catch {
    // Storage may be blocked; the position is a convenience.
  }
}

/**
 * Scroll position per screen for the app shell, as the page scrolls as a whole.
 * - PUSH and REPLACE to a new path open at the top (a query-string change does
 *   not move; a hash scrolls to its anchor).
 * - POP restores the position. The browser gives up before the list is painted,
 *   so it is applied while the page grows and held until the height settles.
 */
export function useRouteScroll() {
  const location = useLocation();
  const navigationType = useNavigationType();
  // The `key` of an entry is not unique to one address (the first entry of a
  // tab is always "default"), so the address is part of what names it.
  const entry = `${location.key}|${location.pathname}${location.search}`;
  const current = useRef(entry);
  const restoring = useRef(false);
  const shownPath = useRef<string | null>(null);
  const shownHash = useRef("");

  useEffect(() => {
    try {
      window.history.scrollRestoration = "manual";
    } catch {
      // Not every environment lets it be set.
    }
    const record = () => {
      if (!restoring.current) remember(current.current, window.scrollY);
    };
    window.addEventListener("scroll", record, { passive: true });
    // Read at the tap too (capture): a scroll is reported a frame late, after the
    // next screen may have replaced this one.
    window.addEventListener("click", record, true);
    return () => {
      window.removeEventListener("scroll", record);
      window.removeEventListener("click", record, true);
    };
  }, []);

  // Before the new screen paints, so the browser's clamping scroll is filed under
  // it. A replaced entry carries its position on.
  useLayoutEffect(() => {
    current.current = entry;
    if (navigationType === "REPLACE") remember(entry, window.scrollY);
  }, [entry, navigationType]);

  useEffect(() => {
    const first = shownPath.current === null;
    const pathChanged = !first && shownPath.current !== location.pathname;
    shownPath.current = location.pathname;
    // Following a link out of a section (`#people`) to the page itself. A hash
    // taken off in place, as a closed window does, leaves the reader there.
    const leftSection =
      navigationType === "PUSH" &&
      shownHash.current !== "" &&
      location.hash === "";
    shownHash.current = location.hash;

    if (navigationType !== "POP") {
      if ((pathChanged || leftSection) && !location.hash) window.scrollTo(0, 0);
      return;
    }
    if (location.hash) return;

    const target = readPositions()[entry] ?? 0;
    if (target <= 0) {
      if (!first) window.scrollTo(0, 0);
      return;
    }

    restoring.current = true;
    let frame = 0;
    let handle = 0;
    let settled = 0;
    let lastHeight = -1;
    const stop = () => {
      restoring.current = false;
      cancelAnimationFrame(handle);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
    const step = () => {
      const height = document.documentElement.scrollHeight;
      const reachable = height - window.innerHeight;
      window.scrollTo(0, Math.min(target, Math.max(reachable, 0)));
      settled = reachable >= target && height === lastHeight ? settled + 1 : 0;
      lastHeight = height;
      if (settled >= SETTLED_FRAMES || ++frame >= RESTORE_FRAMES) stop();
      else handle = requestAnimationFrame(step);
    };
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", stop);
    step();
    return stop;
    // All of these change together, with the entry: one run per screen shown.
  }, [entry, navigationType, location.pathname, location.hash]);
}
