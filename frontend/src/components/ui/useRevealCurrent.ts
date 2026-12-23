import * as React from "react";
import { SCROLL_CUE_WIDTH } from "@/components/ui/scrollCue";

/**
 * Scrolls a sideways track to the entry that says where the reader is.
 *
 * It moves when that entry becomes the current one, and only then: a later
 * render leaves the reader's own scrolling be. The track alone moves;
 * `scrollIntoView` would scroll the page too.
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
