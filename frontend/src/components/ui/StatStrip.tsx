import type { ComponentProps, ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

export type StatTone =
  "default" | "info" | "warning" | "danger" | "success" | "muted";

// Only the value is coloured; `text-on-*` flips with the theme (UI_GUIDELINES
// §1.1).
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
function toneOf(tone: StatTone, value: ReactNode): StatTone {
  return value === 0 && tone !== "muted" ? "default" : tone;
}

/**
 * One headline figure: the strip draws its own with this, and a figure that
 * stands alone (a total, a price to charge) is drawn with it directly.
 * `className` is for its place, never its size.
 */
export function StatFigure({
  tone = "default",
  className,
  children,
  ...rest
}: ComponentProps<"span"> & { tone?: StatTone }) {
  return (
    <span
      className={cn(
        "stat-figure break-words text-xl font-semibold tabular-nums leading-tight",
        TONE[toneOf(tone, children)],
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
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

// Cell basis by count: cells grow to fill the row, and none shrinks below its
// longest unbreakable run (an amount with currency moves to the next row).
function basisFor(count: number, phoneRow: boolean, narrow: boolean): string {
  if (narrow && count > 3) return HALF;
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
      <StatFigure tone={item.tone}>{item.value}</StatFigure>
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

/** The overview's headline figures: one ruled strip, label above figure, left aligned. */
export function StatStrip({
  items,
  className,
  phoneRow = false,
  narrow = false,
  footer,
}: {
  items: readonly StatItem[];
  className?: string;
  /** Three short counts side by side on a phone instead of stacked. */
  phoneRow?: boolean;
  /** The strip stands in a sheet or a column: more than three figures go two by two. */
  narrow?: boolean;
  /** A full row under the figures, inside the frame: a drawing of them. */
  footer?: ReactNode;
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
            basisFor(items.length, phoneRow, narrow),
          )}
        >
          <Cell item={item} tight={tight} />
        </div>
      ))}
      {footer && (
        <div className="basis-full bg-surface-card px-5 py-4">{footer}</div>
      )}
    </div>
  );
}
