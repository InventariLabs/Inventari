import { lazy, useEffect } from "react";
import i18next from "i18next";
import { toast } from "sonner";
import { hasUnsavedWork } from "@/hooks/useFormGuard";

/**
 * A lazy route or part whose chunk cannot be fetched.
 *
 * A deploy renames the hashed files under `/assets`, and a tab opened before it
 * holds the old names; a restart can also drop a request for a moment. The
 * bundler dispatches `vite:preloadError` for every dynamic import that fails,
 * so one listener covers every `lazy()` in the app. It reloads once, which
 * brings the new `index.html`, and a guard keeps a chunk that is really gone
 * from turning that into a loop. A failure that outlives the guard reaches the
 * error screens, which recognise it with `isStaleChunkError`.
 *
 * A reload drops what a form holds, and without a connection it ends on the
 * browser's own error page. In both cases the page stays and a notice offers
 * the reload. A part inside a screen is declared with `lazyPart`, so that its
 * failure leaves the screen around it standing.
 */

export const RELOAD_GUARD_KEY = "inventari.staleChunkReloadAt";

/** A second failure within this window is shown, not retried. */
export const RELOAD_GUARD_MS = 30_000;

// Chromium, Firefox and Safari word the same failure three ways; the CSS
// wording is the bundler's own, for a stylesheet that rides with a chunk.
const STALE_CHUNK_MESSAGE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** Matched on the browser's wording, which is never shown to the reader. */
export function isStaleChunkError(error: unknown): boolean {
  return error instanceof Error && STALE_CHUNK_MESSAGE.test(String(error));
}

/** True when this tab may reload now; records the attempt either way it can. */
function claimReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    return true;
  } catch {
    // Without a place for the guard a reload could repeat forever.
    return false;
  }
}

/** What an error screen says about a chunk that did not load. */
export function staleChunkCopy(): { title: string; body: string } {
  return navigator.onLine
    ? {
        title: i18next.t("common:errors.newVersionTitle"),
        body: i18next.t("common:errors.newVersionBody"),
      }
    : {
        title: i18next.t("common:errors.modulesNotLoadedTitle"),
        body: i18next.t("common:errors.partNotLoadedBody"),
      };
}

const reloadPage = () => window.location.reload();

function sayPartNotLoaded(reload: () => void): void {
  const { title, body } = staleChunkCopy();
  toast.warning(title, {
    id: "part-not-loaded",
    // The notice stands over work a reload would drop, so it says so in
    // both cases; the error screen has nothing left to lose.
    description: navigator.onLine
      ? i18next.t("common:errors.newVersionNoticeBody")
      : body,
    duration: Infinity,
    action: {
      label: i18next.t("common:errors.reloadPage"),
      onClick: (event) => {
        // The browser asks before it drops a filled form; the notice has to
        // outlast a "stay here".
        event.preventDefault();
        reload();
      },
    },
  });
}

/** Stands where a part would be, and repeats the notice each time it opens. */
function MissingPart(): null {
  useEffect(() => {
    sayPartNotLoaded(reloadPage);
  }, []);
  return null;
}

/** Whatever `lazy()` accepts. */
type Part = Awaited<ReturnType<Parameters<typeof lazy>[0]>>["default"];

/** `lazy()` for a part inside a screen, rather than the screen itself. */
export function lazyPart<T extends Part>(load: () => Promise<{ default: T }>) {
  return lazy<T>(() =>
    load().catch((error: unknown) => {
      if (!isStaleChunkError(error)) throw error;
      // It takes no props, so it can stand where any part would.
      return { default: MissingPart as unknown as T };
    }),
  );
}

/** Returns the function that removes the listener again. */
export function installStaleChunkRecovery(
  reload: () => void = reloadPage,
): () => void {
  const onPreloadError = (event: Event) => {
    const { payload } = event as Event & { payload?: unknown };
    if (!isStaleChunkError(payload)) return;
    if (!navigator.onLine || hasUnsavedWork()) sayPartNotLoaded(reload);
    else if (claimReload()) reload();
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => window.removeEventListener("vite:preloadError", onPreloadError);
}
