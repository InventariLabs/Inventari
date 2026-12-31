import * as React from "react";
import { SCROLL_CUE_WIDTH } from "@/components/ui/scrollCue";

/**
 * Scrolls a sideways track to the current entry when it becomes current, and
 * keeps it in view while the row changes size (a font or a count arriving), until
 * the reader scrolls it. `scrollIntoView` would move the page too.
 */
export function useRevealCurrent(
  trackRef: React.RefObject<HTMLElement | null>,
  selector: string,
  onReveal?: () => void,
) {
  const revealed = React.useRef<Element | null>(null);
  const observer = React.useRef<ResizeObserver | null>(null);
  React.useEffect(
    () => () => {
      observer.current?.disconnect();
      revealed.current = null;
    },
    [],
  );
  React.useEffect(() => {
    const el = trackRef.current;
    const current = el?.querySelector(selector) ?? null;
    if (!el || current === revealed.current) return;
    revealed.current = current;
    observer.current?.disconnect();
    if (!current) return;
    const reveal = () => {
      const track = el.getBoundingClientRect();
      const box = current.getBoundingClientRect();
      // Clear of the arrow that may stand at either end.
      const past = box.right + SCROLL_CUE_WIDTH - track.right;
      const short = track.left + SCROLL_CUE_WIDTH - box.left;
      if (past > 0) el.scrollLeft += past;
      else if (short > 0) el.scrollLeft = Math.max(0, el.scrollLeft - short);
      onReveal?.();
      return el.scrollLeft;
    };
    let restingAt = reveal();
    observer.current = new ResizeObserver(() => {
      if (el.scrollLeft === restingAt) restingAt = reveal();
    });
    observer.current.observe(el);
    for (const child of Array.from(el.children))
      observer.current.observe(child);
  });
}
