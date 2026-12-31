import { useRef } from "react";
import {
  defaultRangeExtractor,
  useWindowVirtualizer,
} from "@tanstack/react-virtual";

/** From this many rows a list draws only the ones in view, unless it says. */
export const VIRTUALISE_FROM = 100;

/** What a drawn row carries so that its real height is measured. */
export interface MeasuredRowProps {
  "data-index"?: number;
  ref?: (element: HTMLElement | null) => void;
}

/** How far down the page an element starts. */
const pageTop = (element: HTMLElement | null) =>
  element
    ? Math.round(element.getBoundingClientRect().top + window.scrollY)
    : 0;

const byIndex = (index: number) => index;

/**
 * The rows of a long list that are in view, and the height of the rest.
 *
 * The page scrolls, not a box inside it. Spacer rows above and below stand in
 * for the rows left out: a row taken out of flow stops being a row of its list,
 * for layout and for a screen reader. A drawn row reports its real height. A
 * list whose rows can be reordered or removed needs `getItemKey`, so that a
 * height stays with its row. A row in `keep` is drawn wherever the page stands,
 * with `gapBefore` for the rows left out above it: one holding the focus, or one
 * about to be scrolled to.
 */
export function useWindowedRows<List extends HTMLElement>(
  count: number,
  estimateSize: (index: number) => number,
  {
    from = VIRTUALISE_FROM,
    getItemKey = byIndex,
    keep = [],
  }: {
    from?: number;
    getItemKey?: (index: number) => string | number;
    keep?: number[];
  } = {},
) {
  const listRef = useRef<List>(null);
  const virtual = count >= from;
  const virtualizer = useWindowVirtualizer({
    count,
    estimateSize,
    getItemKey,
    overscan: 12,
    enabled: virtual,
    // Rows from the first render, before the window is measured: a screen may
    // focus one as soon as it is there.
    initialRect: { width: window.innerWidth, height: window.innerHeight },
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...keep])].sort(
        (a, b) => a - b,
      ),
    // Read again with every render: what stands above the list changes.
    scrollMargin: pageTop(listRef.current),
  });
  const items = virtual ? virtualizer.getVirtualItems() : [];
  const { scrollMargin } = virtualizer.options;
  const drawn: {
    index: number;
    gapBefore: number;
    rowProps: MeasuredRowProps;
  }[] = virtual
    ? items.map(({ index, start }, at) => ({
        index,
        gapBefore: at ? start - items[at - 1].end : 0,
        rowProps: { "data-index": index, ref: virtualizer.measureElement },
      }))
    : Array.from({ length: count }, (_, index) => ({
        index,
        gapBefore: 0,
        rowProps: {},
      }));
  return {
    listRef,
    drawn,
    paddingTop: items.length ? items[0].start - scrollMargin : 0,
    paddingBottom: items.length
      ? virtualizer.getTotalSize() -
        (items[items.length - 1].end - scrollMargin)
      : 0,
  };
}
