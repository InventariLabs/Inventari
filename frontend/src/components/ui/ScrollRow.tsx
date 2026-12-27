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
   * `false` for a table or calendar, where a full-height arrow would cover cells;
   * only the fade shows.
   */
  arrows?: boolean;
}

/**
 * A horizontal scroller that shows there is more: the scrollbar is hidden and an
 * arrow over a fade marks each end with content behind it (a fade alone reads as
 * a cut-off label).
 *
 * A child with `aria-current="page"` or `data-current` is scrolled into view.
 * Children stay focusable, so the container adds no tab stop. The track's `px-1
 * -mx-1 py-1 -my-1` leaves room for rings and outlines, which clip once
 * `overflow-x` is not `visible`.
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
