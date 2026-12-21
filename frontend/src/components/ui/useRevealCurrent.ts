import * as React from "react";

/** Room left beyond the revealed entry, so an edge fade does not cover it. */
const MARGIN = 24;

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
    const past = box.right + MARGIN - track.right;
    if (past > 0) el.scrollLeft += past;
    else if (box.left < track.left)
      el.scrollLeft -= track.left - box.left + MARGIN;
    onReveal?.();
  });
}
