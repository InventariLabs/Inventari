import { useCallback, useState } from "react";

/**
 * Paging a keyset list: forward, or back to any page seen, from the cursors kept.
 * When `question` (the filters) changes, start again at page one.
 */
export function useKeysetPaging(question: unknown) {
  const key = JSON.stringify(question);
  const [asked, setAsked] = useState(key);
  const [page, setPage] = useState(0);
  // cursors[i] opens page i + 1; page 0 needs none.
  const [cursors, setCursors] = useState<string[]>([]);

  if (key !== asked) {
    setAsked(key);
    setPage(0);
    setCursors([]);
  }

  const goNext = useCallback(
    (nextCursor: string | null | undefined) => {
      if (!nextCursor) return;
      setCursors((seen) => {
        const kept = seen.slice(0, page);
        kept[page] = nextCursor;
        return kept;
      });
      setPage(page + 1);
    },
    [page],
  );

  const goPrev = useCallback(() => setPage((p) => Math.max(0, p - 1)), []);

  return {
    /** Zero-based index of the page on screen. */
    page,
    /** The cursor to ask for this page with; none for the first. */
    cursor: page === 0 ? undefined : cursors[page - 1],
    goNext,
    goPrev,
  };
}
