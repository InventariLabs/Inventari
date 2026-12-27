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
 * Go to `target` by popping if it is the entry before, or if that entry is
 * unknown (a reload) but exists; else replace this entry, so history gets no
 * second copy.
 */
function goTo(
  navigate: NavigateFunction,
  location: Location,
  target: string,
  before: string | undefined,
): void {
  const targetPath = trimmed(target.split(/[?#]/)[0]);
  const popsToIt =
    before === undefined
      ? hasHistoryToPop(location)
      : trimmed(before) === targetPath;
  if (popsToIt) navigate(-1);
  else navigate(target, { replace: true });
}

/**
 * The previous entry's path while known. Module level: header and screens both
 * ask, and there is one shell per tab.
 */
let entryBefore: string | undefined;

/**
 * Kept in `sessionStorage` with the current entry's key, so a reload (a
 * backgrounded phone tab) does not turn "unknown" into "pop".
 */
const BEFORE_STORE = "inventari.shell-entry-before";

function loadBefore(key: string): string | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(BEFORE_STORE) ?? "null");
    return saved?.key === key && typeof saved.path === "string"
      ? saved.path
      : undefined;
  } catch {
    return undefined;
  }
}

function saveBefore(key: string, path: string | undefined): void {
  try {
    if (path === undefined) sessionStorage.removeItem(BEFORE_STORE);
    else sessionStorage.setItem(BEFORE_STORE, JSON.stringify({ key, path }));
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

  // A push records the screen it left, a replace keeps the value, a pop says
  // nothing; a reload reads it from storage.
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
    else if (navigationType === "POP") before.current = undefined;
    entryBefore = before.current;
    saveBefore(location.key, before.current);
    current.current = { key: location.key, path: location.pathname };
  }, [location, navigationType]);

  return () => {
    if (returnTarget) {
      goTo(navigate, location, returnTarget, before.current);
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
 * A button back to a named screen: pops if that screen is the previous entry,
 * else replaces this one, so Back never returns to the finished form.
 */
export function useBackToScreen(target: string): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return () => goTo(navigate, location, target, entryBefore);
}
