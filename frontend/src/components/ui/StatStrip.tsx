import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

export type StatTone =
  "default" | "info" | "warning" | "danger" | "success" | "muted";

// The value takes the colour, the label never does: a figure that means
// something says so once, in the one place the eye lands. `text-on-*` is the
// half of each pair that flips with the theme (UI_GUIDELINES §1.1).
const TONE: Record<StatTone, string> = {
  default: "text-on",
  info: "text-on-info",
  warning: "text-on-warning",
  danger: "text-on-danger",
  success: "text-on-success",
  muted: "text-on-muted",
};

export interface StatItem {
  key: string;
  label: string;
  value: ReactNode;
  tone?: StatTone;
  /** One line (or a few) under the figure: what it counts, what it leaves out. */
  note?: ReactNode;
  /** Makes the whole cell the link that opens what the figure counts. */
  href?: string;
}

// Literal class names, one row per cell count, so every row of the grid is
// full at every width and the hairlines never show an empty cell.
function columnsFor(count: number): string {
  switch (count) {
    case 1:
      return "grid-cols-1";
    case 2:
      return "grid-cols-2";
    case 3:
      return "grid-cols-1 sm:grid-cols-3";
    case 4:
      return "grid-cols-2 sm:grid-cols-4";
    case 5:
      return "grid-cols-2 sm:grid-cols-5";
    case 6:
      return "grid-cols-2 md:grid-cols-3 lg:grid-cols-6";
    default:
      return "grid-cols-2 sm:grid-cols-4";
  }
}

const CELL = "flex h-full flex-col gap-1 bg-surface-card px-5 py-4";

// Intl.NumberFormat joins an amount to its currency with a non-breaking
// space, so the line breaker sees one word and break-words cuts the currency
// code itself. A regular space next to the amount gives the currency a whole
// break opportunity while the digits keep their non-breaking separators.
const CURRENCY_SEPARATOR =
  /(\d)[\u00a0\u202f](?=[^\d\s])|([^\d\s])[\u00a0\u202f](?=\d)/g;

function breakableValue(value: ReactNode): ReactNode {
  if (typeof value !== "string") return value;
  return value.replace(CURRENCY_SEPARATOR, "$1$2 ");
}

function Cell({ item }: { item: StatItem }) {
  const body = (
    <>
      <span className="text-xs text-on-muted">{item.label}</span>
      <span
        className={cn(
          "break-words text-xl font-semibold tabular-nums leading-tight",
          TONE[item.tone ?? "default"],
        )}
      >
        {breakableValue(item.value)}
      </span>
      {item.note && (
        <span className="mt-0.5 flex flex-col gap-1 text-xs text-on-secondary">
          {item.note}
        </span>
      )}
    </>
  );
  if (item.href) {
    return (
      <Link
        to={item.href}
        className={cn(
          CELL,
          "transition-colors hover:bg-surface-raised",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500",
        )}
      >
        {body}
      </Link>
    );
  }
  return <div className={CELL}>{body}</div>;
}

/**
 * The figures at the top of an overview: one surface, one row of cells,
 * hairlines between them. The label sits above the figure and both are
 * left-aligned — a row of grey boxes with centred captions reads as a
 * template; one ruled strip reads as a summary.
 */
export function StatStrip({
  items,
  className,
}: {
  items: readonly StatItem[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid gap-px overflow-hidden rounded-xl border border-border bg-border",
        columnsFor(items.length),
        className,
      )}
    >
      {items.map((item, index) => (
        <div
          key={item.key}
          className={cn(
            "min-w-0",
            // An odd count leaves a lone cell on the last phone row; it takes
            // the whole row rather than leave a hole in the hairline grid.
            items.length === 5 && index === 4 && "col-span-2 sm:col-span-1",
          )}
        >
          <Cell item={item} />
        </div>
      ))}
    </div>
  );
}
