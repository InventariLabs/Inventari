import { useCallback, useEffect } from "react";
import { useSearchParams } from "react-router-dom";

// The writes the screen has not rendered yet. One list for every caller: there
// is one address, and two hooks on one screen must build on each other.
let unrendered: string[] = [];

/**
 * Query parameters with safe writes. The router commits in a transition, so
 * writes in quick succession would each start from the old address and undo each
 * other; each builds on the pending ones, which are dropped once the screen shows
 * the last of them, or an address that is none of them (someone else navigated,
 * and wins). `writeParams` replaces the entry; `{ push: true }` adds one, for a
 * state Back should leave.
 */
export function useQueuedSearchParams() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rendered = searchParams.toString();
  useEffect(() => {
    const stillToCome =
      unrendered.includes(rendered) && unrendered.at(-1) !== rendered;
    if (!stillToCome) unrendered = [];
  }, [rendered]);
  const writeParams = useCallback(
    (edit: (next: URLSearchParams) => void, write?: { push?: boolean }) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(unrendered.at(-1) ?? current);
          edit(next);
          unrendered.push(next.toString());
          return next;
        },
        { replace: !write?.push },
      );
    },
    [setSearchParams],
  );
  return [searchParams, writeParams] as const;
}
