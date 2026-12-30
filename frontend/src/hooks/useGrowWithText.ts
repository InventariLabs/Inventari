import { useLayoutEffect, type RefObject } from "react";

/**
 * Keeps a textarea as tall as its text, from the height it opens at. A field
 * that is not laid out (a closed tab) measures 0 and keeps that height.
 * `redrawn` measures again when the field is mounted anew.
 */
export function useGrowWithText(
  field: RefObject<HTMLTextAreaElement>,
  value: string,
  redrawn?: unknown,
) {
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "";
    if (el.scrollHeight > el.clientHeight) {
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    }
  }, [field, value, redrawn]);
}
