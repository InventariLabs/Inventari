import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Pixels at a cut end: the 44px arrow plus a 12px fade. Scrolling into view
 * leaves this much room.
 */
export const SCROLL_CUE_WIDTH = 56;
const ARROW_WIDTH = 44;

/** The classes of a sideways track that announces its overflow itself. */
export const SCROLL_TRACK =
  "overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

interface Edges {
  start: boolean;
  end: boolean;
}

/** Which ends of a sideways track have content behind them. */
export function useScrollEdges(
  trackRef: React.RefObject<HTMLElement | null>,
  content: React.ReactNode,
) {
  const [edges, setEdges] = React.useState<Edges>({ start: false, end: false });

  const measure = React.useCallback(() => {
    const el = trackRef.current;
    const start = !!el && el.scrollLeft > 1;
    // 1px slack: fractional widths make scrollLeft land just short of the end.
    const end = !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((prev) =>
      prev.start === start && prev.end === end ? prev : { start, end },
    );
  }, [trackRef]);

  React.useEffect(() => {
    const el = trackRef.current;
    measure();
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [trackRef, measure, content]);

  return { edges, measure };
}

/**
 * A mask, not a gradient overlay, so it works on any background; with `arrows`
 * the content is gone under the arrow.
 */
export function edgeMask(
  { start, end }: Edges,
  arrows: boolean,
): React.CSSProperties | undefined {
  if (!start && !end) return undefined;
  const gone = arrows ? ARROW_WIDTH : 0;
  const full = arrows ? SCROLL_CUE_WIDTH : 24;
  const mask = `linear-gradient(to right, ${
    start ? `transparent ${gone}px, #000 ${full}px` : "#000 0"
  }, ${
    end
      ? `#000 calc(100% - ${full}px), transparent calc(100% - ${gone}px)`
      : "#000 100%"
  })`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/**
 * Arrows that scroll a track by a screenful, over it in a shared `relative`
 * parent. Pointer only (hidden spans, not buttons): entries are already tabbable
 * and a `tablist` may hold only tabs.
 */
export function ScrollArrows({
  trackRef,
  edges,
}: {
  trackRef: React.RefObject<HTMLElement | null>;
  edges: Edges;
}) {
  const move = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(el.clientWidth - 2 * SCROLL_CUE_WIDTH, 88);
    const still = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    el.scrollBy({
      left: direction * step,
      behavior: still ? "auto" : "smooth",
    });
  };
  return (
    <>
      {(["start", "end"] as const)
        .filter((edge) => edges[edge])
        .map((edge) => {
          const Icon = edge === "start" ? ChevronLeft : ChevronRight;
          return (
            <span
              key={edge}
              aria-hidden="true"
              data-scroll-arrow={edge}
              onClick={() => move(edge === "start" ? -1 : 1)}
              className={cn(
                // As tall as the row, and never under the 44px a thumb needs:
                // a shorter row has the arrow reach past it above and below.
                "absolute top-1/2 z-10 flex h-full min-h-touch w-touch -translate-y-1/2 cursor-pointer items-center justify-center text-on-secondary hover:text-on",
                edge === "start" ? "left-0" : "right-0",
              )}
            >
              <Icon size={20} />
            </span>
          );
        })}
    </>
  );
}
