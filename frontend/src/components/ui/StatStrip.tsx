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

// A count of zero reports nothing, so no meaning colours it: a red nought
// reads as trouble. "muted" is no signal and stays.
function toneOf({ tone = "default", value }: StatItem): StatTone {
  return value === 0 && tone !== "muted" ? "default" : tone;
}

export interface StatItem {
  key: string;
  label: string;
  value: ReactNode;
  /** What a figure means; a count of zero (the number) is drawn without it. */
  tone?: StatTone;
  /** One line (or a few) under the figure: what it counts, what it leaves out. */
  note?: ReactNode;
  /** Makes the whole cell the link that opens what the figure counts. */
  href?: string;
}

const HALF = "basis-[calc(50%-1px)]";

// The share of the row a cell starts from, by cell count. Cells grow to fill
// their row, so the hairlines never show an empty cell, and none gets narrower
// than its longest unbreakable run: an amount with its currency wider than its
// share sends a cell to the next row instead of breaking inside itself.
function basisFor(count: number, phoneRow: boolean): string {
  switch (count) {
    case 1:
      return "basis-full";
    case 2:
      return HALF;
    case 3:
      return phoneRow ? "basis-0" : "basis-full sm:basis-0";
    case 4:
    case 5:
      return `${HALF} sm:basis-0`;
    case 6:
      return `${HALF} md:basis-[calc(33.333%-1px)] lg:basis-0`;
    default:
      return `${HALF} sm:basis-[calc(25%-1px)]`;
  }
}

const CELL = "flex h-full flex-col gap-1 bg-surface-card px-5 py-4";

function Cell({ item, tight }: { item: StatItem; tight: boolean }) {
  const cell = cn(CELL, tight && "px-3 sm:px-5");
  const body = (
    <>
      <span className="text-xs text-on-muted">{item.label}</span>
      <span
        className={cn(
          "break-words text-xl font-semibold tabular-nums leading-tight",
          TONE[toneOf(item)],
        )}
      >
        {item.value}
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
          cell,
          "transition-colors hover:bg-surface-raised",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500",
        )}
      >
        {body}
      </Link>
    );
  }
  return <div className={cell}>{body}</div>;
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
  phoneRow = false,
}: {
  items: readonly StatItem[];
  className?: string;
  /**
   * Keeps three short counts side by side on a phone, where three cells
   * otherwise stack to leave room for amounts with their currency.
   */
  phoneRow?: boolean;
}) {
  const tight = phoneRow && items.length === 3;
  return (
    <div
      className={cn(
        "flex flex-wrap gap-px overflow-hidden rounded-xl border border-border bg-border",
        className,
      )}
    >
      {items.map((item) => (
        <div
          key={item.key}
          // `max-w-full` is what lets a run longer than the whole strip break.
          className={cn(
            "max-w-full shrink grow",
            basisFor(items.length, phoneRow),
          )}
        >
          <Cell item={item} tight={tight} />
        </div>
      ))}
    </div>
  );
}
