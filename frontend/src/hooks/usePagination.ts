import { useState, useEffect } from "react";

/**
 * Client-side pagination over an in-memory array. `filters` is what the reader has
 * narrowed the list by, as one string: a new one starts at the first page, while a
 * record added or removed leaves the page where it is.
 *
 * @example
 * const { skip, limit, onPrev, onNext } = usePagination(items.length, 10, search);
 * const visible = items.slice(skip, skip + limit);
 * // <Pagination skip={skip} limit={limit} total={items.length} onPrev={onPrev} onNext={onNext} />
 */
export function usePagination(total: number, limit: number, filters: string) {
  const [skip, setSkip] = useState(0);

  useEffect(() => {
    setSkip(0);
  }, [filters]);

  // A list that got shorter has no page past its last one.
  useEffect(() => {
    const lastPage = Math.max(Math.ceil(total / limit) - 1, 0);
    setSkip((s) => Math.min(s, lastPage * limit));
  }, [total, limit]);

  const onPrev = () => setSkip((s) => Math.max(s - limit, 0));
  const onNext = () => setSkip((s) => (s + limit < total ? s + limit : s));
  const reset = () => setSkip(0);
  /** Jump to a zero-based page — what the shared Pagination's page picker asks for. */
  const setPage = (page: number) => setSkip(Math.max(page, 0) * limit);

  return { skip, limit, onPrev, onNext, reset, setPage };
}
