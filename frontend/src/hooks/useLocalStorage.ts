import { useCallback, useState } from "react";
import { readJson, writeJson } from "@/lib/localStorage";

/**
 * `useState` backed by `localStorage`, for values that drive rendering.
 * Imperative reads and writes in handlers use `readJson`/`writeJson` from
 * `@/lib/localStorage`.
 */
export function useLocalStorage<T>(
  key: string,
  initialValue: T,
): [T, (value: T | ((prev: T) => T)) => void] {
  const [stored, setStored] = useState<T>(() => readJson(key, initialValue));

  const setValue = useCallback(
    (value: T | ((prev: T) => T)) => {
      setStored((prev) => {
        const next =
          typeof value === "function" ? (value as (p: T) => T)(prev) : value;
        writeJson(key, next);
        return next;
      });
    },
    [key],
  );

  return [stored, setValue];
}
