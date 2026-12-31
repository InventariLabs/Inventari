import { useEffect, useRef } from "react";
import {
  useLocation,
  useNavigate,
  useNavigationType,
  type Location,
  type NavigateFunction,
} from "react-router-dom";
import { useReturnTarget } from "@/hooks/useReturnTarget";

const trimmed = (path: string) => path.replace(/\/+$/, "") || "/";

/**
 * One level up within the module, never above its root, skipping paths with no
 * screen (`/warehouse/documents/42` has no `/warehouse/documents`); null when the
 * module has none above.
 */
function parentWithinModule(
  pathname: string,
  basePath: string,
  routeExists: (path: string) => boolean,
): string | null {
  const base = trimmed(basePath);
  const inside = (path: string) => path === base || path.startsWith(`${base}/`);
  let parent = trimmed(pathname).split("/").slice(0, -1).join("/") || "/";
  while (inside(parent)) {
    if (routeExists(parent)) return parent;
    if (parent === base) break;
    parent = parent.split("/").slice(0, -1).join("/") || "/";
  }
  return null;
}

/**
 * Whether there is an earlier in-app entry to pop. A `replace` changes `key`
 * without adding an entry, so trust `history.state.idx`; a memory router has only
 * the initial "default" key.
 */
export function hasHistoryToPop(location: Location): boolean {
  const idx: unknown = window.history.state?.idx;
  return typeof idx === "number" ? idx > 0 : location.key !== "default";
}

/**
 * Go to `target` by popping if it is the entry before; else replace this entry,
 * so history gets no second copy.
 */
function goTo(
  navigate: NavigateFunction,
  target: string,
  before: string | undefined,
): void {
  const targetPath = trimmed(target.split(/[?#]/)[0]);
  if (before !== undefined && trimmed(before) === targetPath) navigate(-1);
  else navigate(target, { replace: true });
}

/**
 * The previous entry's path while known. Module level: header and screens both
 * ask, and there is one shell per tab.
 */
let entryBefore: string | undefined;

/**
 * `[entry key, path before it]`, newest last, in `sessionStorage`: the browser's
 * Back and Forward and a reload land on an entry whose own push is long past.
 */
const BEFORE_STORE = "inventari.shell-entries-before";
const ENTRIES_KEPT = 100;

function savedEntries(): [string, string][] {
  try {
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(BEFORE_STORE) ?? "[]",
    );
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function loadBefore(key: string): string | undefined {
  return savedEntries().find(([saved]) => saved === key)?.[1];
}

function saveBefore(key: string, path: string | undefined): void {
  if (path === undefined) return;
  const others = savedEntries().filter(([saved]) => saved !== key);
  try {
    sessionStorage.setItem(
      BEFORE_STORE,
      JSON.stringify([...others, [key, path]].slice(-ENTRIES_KEPT)),
    );
  } catch {
    // Storage unavailable: the entry before is unknown after a reload.
  }
}

/**
 * The phone header's Back arrow:
 * 1. a screen reached from another module goes where that screen named
 *    (`useReturnTarget`), popping if it is the entry before;
 * 2. a module root leads home;
 * 3. otherwise pop, keeping the list's filter and scroll;
 * 4. with no history (direct link), climb to the nearest registered screen above,
 *    else home.
 */
export function useShellBack(
  basePath: string | undefined,
  homePath: string,
  routeExists: (path: string) => boolean = () => true,
): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const returnTarget = useReturnTarget();

  // A push records the screen it left, a replace keeps the value; a pop and a
  // reload read what was recorded for the entry they land on.
  const current = useRef({ key: location.key, path: location.pathname });
  const before = useRef<string | undefined>(undefined);
  useEffect(() => {
    before.current = entryBefore = loadBefore(current.current.key);
    return () => {
      entryBefore = undefined;
    };
  }, []);
  useEffect(() => {
    if (current.current.key === location.key) return;
    if (navigationType === "PUSH") before.current = current.current.path;
    else if (navigationType === "POP")
      before.current = loadBefore(location.key);
    entryBefore = before.current;
    saveBefore(location.key, before.current);
    current.current = { key: location.key, path: location.pathname };
  }, [location, navigationType]);

  return () => {
    if (returnTarget) {
      // The linking screen named itself, so an entry before that is unknown (a
      // reload) is taken to be it.
      if (before.current === undefined && hasHistoryToPop(location))
        navigate(-1);
      else goTo(navigate, returnTarget, before.current);
    } else if (!basePath || trimmed(location.pathname) === trimmed(basePath)) {
      navigate(homePath);
    } else if (hasHistoryToPop(location)) {
      navigate(-1);
    } else {
      // Nothing in the history to pop: one screen up, or home when the module
      // has none above this one.
      navigate(
        parentWithinModule(location.pathname, basePath, routeExists) ??
          homePath,
        { replace: true },
      );
    }
  };
}

/**
 * A button or link to a named screen: pops if that screen is known to be the
 * previous entry, else replaces this one, so Back never returns to the finished
 * form.
 */
export function useBackToScreen(target: string): () => void {
  const navigate = useNavigate();
  return () => goTo(navigate, target, entryBefore);
}
