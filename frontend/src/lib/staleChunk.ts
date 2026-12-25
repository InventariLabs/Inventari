/**
 * A lazy route whose chunk cannot be fetched.
 *
 * A deploy renames the hashed files under `/assets`, and a tab opened before it
 * holds the old names; a restart can also drop a request for a moment. The
 * bundler dispatches `vite:preloadError` for every dynamic import that fails,
 * so one listener covers every `lazy()` in the app. It reloads once, which
 * brings the new `index.html`, and a guard keeps a chunk that is really gone
 * from turning that into a loop. A failure that outlives the guard reaches the
 * error screens, which recognise it with `isStaleChunkError`.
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

/** Returns the function that removes the listener again. */
export function installStaleChunkRecovery(
  reload: () => void = () => window.location.reload(),
): () => void {
  const onPreloadError = (event: Event) => {
    const { payload } = event as Event & { payload?: unknown };
    if (isStaleChunkError(payload) && claimReload()) reload();
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  return () => window.removeEventListener("vite:preloadError", onPreloadError);
}
