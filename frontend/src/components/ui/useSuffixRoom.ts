import * as React from "react";

/**
 * The room a suffix drawn inside a field takes from it.
 *
 * The suffix sits 12px from the right edge, and its rendered width decides how
 * much right padding the field needs: a character count over-reserves on a
 * long unit like "zł / kg" and cuts the typed figure off in a narrow column.
 */
export function useSuffixRoom(
  suffix: string | undefined,
  keepRoomForFigure: boolean | undefined,
) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    // A hidden field measures zero; the observer reports its width once
    // the suffix is laid out.
    const measure = () => setWidth(node.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [suffix]);

  const measured = suffix ? width : 0;
  return {
    ref,
    // The suffix's own width, the 12px it sits from the right edge, and an
    // 8px gap before the figure.
    input: measured
      ? { paddingRight: `calc(${measured}px + 1.25rem)` }
      : undefined,
    // Beside the suffix: the field's left padding, the figure and the gap.
    wrapper:
      keepRoomForFigure && measured
        ? { minWidth: `calc(${measured}px + 5rem)` }
        : undefined,
  };
}
