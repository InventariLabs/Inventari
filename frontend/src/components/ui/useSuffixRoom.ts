import * as React from "react";

/** Characters a field keeps at least ("1250.75"), for a steady width while typing. */
const FIGURE_CHARACTERS = 7;

/**
 * The room a suffix inside a field takes: its measured width, as a character
 * count over-reserves for long units like "zł / kg".
 */
export function useSuffixRoom(
  suffix: string | undefined,
  keepRoomForFigure: boolean | undefined,
  figure: React.InputHTMLAttributes<HTMLInputElement>["value"],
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
  // Half a `ch` less than the count: a separator is narrower than a digit.
  const characters =
    Math.max(String(figure ?? "").length, FIGURE_CHARACTERS) - 0.5;
  // 2rem and 2px are the paddings, the gap, the suffix's 12px and borders; `ch`
  // is read in the field's font, so the width goes on the field.
  const keep = keepRoomForFigure && measured > 0;
  return {
    ref,
    // The suffix's own width, the 12px it sits from the right edge, and an
    // 8px gap before the figure.
    input: measured
      ? {
          paddingRight: `calc(${measured}px + 1.25rem)`,
          ...(keep && {
            minWidth: `calc(${characters}ch + ${measured}px + 2rem + 2px)`,
          }),
        }
      : undefined,
    // The wrapper's set width gives way to what the field asks for.
    wrapper: keep ? { minWidth: "min-content" } : undefined,
  };
}
