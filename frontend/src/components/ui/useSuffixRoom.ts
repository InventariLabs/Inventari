import * as React from "react";

/**
 * The characters a field keeps room for at least, "1250.75" among them, so
 * it holds one width while such a number is typed.
 */
const FIGURE_CHARACTERS = 7;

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
  // The left padding, the gap before the suffix, its 12px from the edge and
  // the two borders make up the 2rem and 2px. `ch` is read in the field's own
  // font, which is why the width is asked for on the field and not around it.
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
