import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Returns `value` once it has not changed for `delay` ms.
 *
 * @example
 * const [search, setSearch] = useState("");
 * const debouncedSearch = useDebounce(search, 300);
 * // queryKey includes debouncedSearch so we only fetch when typing pauses
 */
export function useDebounce<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    // Skip a settled value: the no-op update lands outside test `act()` and
    // warns.
    if (Object.is(value, debounced)) return;
    const timeout = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timeout);
  }, [value, delay, debounced]);

  return debounced;
}

/**
 * Debounce a *call* (a lookup from `onChange`); cancelled on unmount. The
 * callback is read from a ref, so an inline arrow does not reset the timer.
 */
export function useDebouncedCallback<A extends unknown[]>(
  callback: (...args: A) => void,
  delay = 300,
): (...args: A) => void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  return useCallback(
    (...args: A) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => callbackRef.current(...args), delay);
    },
    [delay],
  );
}
