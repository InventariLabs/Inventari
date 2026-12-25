import * as React from "react";
import { cn } from "@/lib/utils";
import {
  edgeMask,
  SCROLL_TRACK,
  ScrollArrows,
  useScrollEdges,
} from "@/components/ui/scrollCue";
import { useRevealCurrent } from "@/components/ui/useRevealCurrent";

export interface ScrollRowProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Classes for the scrolling track (layout of the row itself). */
  className?: string;
  /** Classes for the box around the track: its place in the parent's layout. */
  containerClassName?: string;
  /**
   * `false` for a table or a calendar, where an arrow as tall as the content
   * would cover cells. The content then only fades at the cut end.
   */
  arrows?: boolean;
}

/**
 * A horizontally scrollable row that says so.
 *
 * A bare `overflow-x-auto` hides its overflow with a hard edge: on a 390px
 * screen the status filters ended at "Confirmed" and nothing suggested that
 * "Completed" and "Cancelled" existed. The browser's own answer — a thick grey
 * scrollbar under the row — reads as a UI element rather than as an affordance.
 *
 * So: the scrollbar is hidden, and whichever end still has content behind it
 * shows an arrow over the faded content. A fade alone reads as a label that was
 * cut off.
 *
 * A child marked `aria-current="page"`, or `data-current` where it is a filter
 * and not a page, is scrolled into view.
 *
 * The children stay focusable, so a keyboard reaches the off-screen items by
 * tabbing; the container deliberately does not add a tab stop of its own.
 *
 * The track carries `px-1 -mx-1 py-1 -my-1`: once `overflow-x` is not
 * `visible`, both axes clip, and a track with no padding is exactly as tall as
 * its tallest child and starts exactly where its first child starts — so
 * anything a child draws outside its border-box (a `ring-*` box-shadow, a
 * focus `outline`, a border) loses the pixels on that side. The vertical half
 * of this was fixed first; the horizontal half was not, and the first chip in
 * every filter row had its left edge shaved off against the clip. The padding
 * gives that paint room on all four sides; the negative margin keeps the
 * surrounding layout unchanged.
 */
export function ScrollRow({
  className,
  containerClassName,
  arrows = true,
  children,
  ...rest
}: ScrollRowProps) {
  const trackRef = React.useRef<HTMLDivElement>(null);
  const { edges, measure } = useScrollEdges(trackRef, children);

  useRevealCurrent(trackRef, '[aria-current="page"], [data-current]', measure);

  const track = (
    <div
      ref={trackRef}
      onScroll={measure}
      style={edgeMask(edges, arrows)}
      className={cn(
        SCROLL_TRACK,
        "px-1 -mx-1 py-1 -my-1",
        // Focus scrolls an entry clear of the arrow.
        arrows && "scroll-px-14",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
  if (!arrows) return track;
  return (
    <div className={cn("relative min-w-0", containerClassName)}>
      {track}
      <ScrollArrows trackRef={trackRef} edges={edges} />
    </div>
  );
}
