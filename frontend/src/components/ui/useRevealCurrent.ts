import * as React from "react";
import { SCROLL_CUE_WIDTH } from "@/components/ui/scrollCue";

/**
 * Scrolls a sideways track to the current entry only when it becomes current, so
 * the reader's own scrolling stays. `scrollIntoView` would move the page too.
 */
export function useRevealCurrent(
  trackRef: React.RefObject<HTMLElement | null>,
  selector: string,
  onReveal?: () => void,
) {
  const revealed = React.useRef<Element | null>(null);
  React.useEffect(() => {
    const el = trackRef.current;
    const current = el?.querySelector(selector) ?? null;
    if (!el || current === revealed.current) return;
    revealed.current = current;
    if (!current) return;
    const track = el.getBoundingClientRect();
    const box = current.getBoundingClientRect();
    // Clear of the arrow that may stand at either end.
    const past = box.right + SCROLL_CUE_WIDTH - track.right;
    const short = track.left + SCROLL_CUE_WIDTH - box.left;
    if (past > 0) el.scrollLeft += past;
    else if (short > 0) el.scrollLeft = Math.max(0, el.scrollLeft - short);
    onReveal?.();
  });
}
