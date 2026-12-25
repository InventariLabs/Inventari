import { useRef } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";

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
 * The page scrolls, not a box inside it, and the rows left out are stood in
 * for by a spacer row above and one below: a row taken out of flow stops being
 * a row of its list, for layout and for a screen reader. A row is as tall as
 * what it says, so a drawn one reports its real height. A list whose rows can
 * be reordered or removed names them with `getItemKey`, so that a height stays
 * with its row.
 */
export function useWindowedRows<List extends HTMLElement>(
  count: number,
  estimateSize: (index: number) => number,
  {
    from = VIRTUALISE_FROM,
    getItemKey = byIndex,
  }: { from?: number; getItemKey?: (index: number) => string | number } = {},
) {
  const listRef = useRef<List>(null);
  const virtual = count >= from;
  const virtualizer = useWindowVirtualizer({
    count,
    estimateSize,
    getItemKey,
    overscan: 12,
    enabled: virtual,
    // Read again with every render: what stands above the list changes.
    scrollMargin: pageTop(listRef.current),
  });
  const items = virtual ? virtualizer.getVirtualItems() : [];
  const { scrollMargin } = virtualizer.options;
  const drawn: { index: number; rowProps: MeasuredRowProps }[] = virtual
    ? items.map(({ index }) => ({
        index,
        rowProps: { "data-index": index, ref: virtualizer.measureElement },
      }))
    : Array.from({ length: count }, (_, index) => ({ index, rowProps: {} }));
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
