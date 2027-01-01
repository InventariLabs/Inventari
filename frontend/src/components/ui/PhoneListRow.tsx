import * as React from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/Checkbox";

/** The frame the rows of a phone list share. */
export function PhoneList({
  className,
  ...props
}: React.HTMLAttributes<HTMLUListElement>) {
  return (
    <ul
      className={cn(
        "overflow-hidden rounded-xl border border-border bg-surface-card",
        className,
      )}
      {...props}
    />
  );
}

/** `to` opens the record's screen, `onOpen` does anything else; with neither the name is plain. */
type PhoneListRowTarget =
  { to?: string; onOpen?: never } | { to?: never; onOpen?: () => void };

export type PhoneListRowProps = Omit<
  React.LiHTMLAttributes<HTMLLIElement>,
  "title" | "value"
> &
  PhoneListRowTarget & {
    /** The record's name: the row's link or button, stretched over the row. */
    title: React.ReactNode;
    /** `h3` where the list stands inside a section with its own `h2`
     *  (UI_GUIDELINES §2.11). */
    titleAs?: "h2" | "h3";
    /**
     * Beside the name; the name line then spans the row and the value sits beside
     * the quiet lines only.
     */
    badges?: React.ReactNode;
    /** A quiet fact at the end of the name's line, such as when an entry was
     *  written. The lines under it then run the row's width. */
    aside?: React.ReactNode;
    /** The one or two quiet lines under the name. */
    children?: React.ReactNode;
    /** What a record in progress adds: one line under the quiet ones and the
     *  value, as wide as both. */
    footer?: React.ReactNode;
    /** One quiet line under all of these, as wide as the name, the value and
     *  the control together: how far something got, with its bar. */
    below?: React.ReactNode;
    /** The number that matters, and a quiet word under it. */
    value?: React.ReactNode;
    subValue?: React.ReactNode;
    /** The one control at the end of the row. */
    action?: React.ReactNode;
    /** A picture before the name. */
    leading?: React.ReactNode;
    /** A checkbox before the row, while the list is selecting. A row that is a
     *  link then ticks it instead of leaving the list. */
    selection?: { checked: boolean; onChange: () => void; label: string };
    /**
     * A row that opens in place: whether it is open now. The row then ends in an
     * arrow, unless a control or an `aside` stands there.
     */
    expanded?: boolean;
    /** What the open row holds, under the row and as wide as it. */
    panel?: React.ReactNode;
    /** The name's line is all there is, so the row takes the height of one that
     *  opens something (UI_GUIDELINES §2.2). */
    oneLine?: boolean;
    /** What a swipe uncovers, and how far the row has moved over it. */
    underlay?: React.ReactNode;
    contentStyle?: React.CSSProperties;
  };

const ROW_TARGET =
  "min-h-6 max-w-full rounded text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring";

/** The name, as what the row is: a link, a button or words alone. */
function RowName({
  to,
  onOpen,
  expanded,
  children,
}: Pick<PhoneListRowProps, "to" | "onOpen" | "expanded" | "children">) {
  const name = <span className="row-name">{children}</span>;
  if (to) {
    return (
      <Link to={to} className={ROW_TARGET}>
        {name}
      </Link>
    );
  }
  if (onOpen) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={expanded}
        className={ROW_TARGET}
      >
        {name}
      </button>
    );
  }
  return name;
}

function rowClasses({
  wraps,
  oneLine,
  checked,
}: {
  wraps: boolean;
  oneLine?: boolean;
  checked?: boolean;
}) {
  return cn(
    "relative flex items-start gap-2 px-3 py-1.5",
    wraps && "flex-wrap gap-y-1",
    oneLine && "min-h-record-row",
    // In a row a status is a word beside the name, not a capital label.
    "[&_[data-slot=badge]]:text-xs [&_[data-slot=badge]]:normal-case [&_[data-slot=badge]]:tracking-normal",
    checked ? "bg-primary-50" : "bg-surface-card",
  );
}

/** The ref reaches the `<li>`, for a windowed list to measure it. */
export const PhoneListRow = React.forwardRef<HTMLLIElement, PhoneListRowProps>(
  function PhoneListRow(
    {
      title,
      titleAs: Name = "h2",
      to,
      onOpen,
      badges,
      aside,
      children,
      footer,
      below,
      value,
      subValue,
      action,
      leading,
      selection,
      expanded,
      panel,
      oneLine,
      underlay,
      contentStyle,
      className,
      ...props
    },
    ref,
  ) {
    const nameLine = (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {/* The name is the row's button (§2.3a): its overlay covers the
          row, and the checkbox and the action stand above it. */}
        <Name className="flex min-w-0 text-sm font-semibold text-on">
          <RowName
            to={selection ? undefined : to}
            onOpen={to && selection ? selection.onChange : onOpen}
            expanded={expanded}
          >
            {title}
          </RowName>
        </Name>
        {badges}
      </div>
    );
    return (
      <li
        ref={ref}
        className={cn(
          // The divider starts where the text does and runs to the frame.
          "relative before:absolute before:left-3 before:right-0 before:top-0 before:z-10 before:h-px before:bg-border first:before:hidden",
          className,
        )}
        {...props}
      >
        {underlay}
        <div
          className={rowClasses({
            wraps: Boolean(below),
            oneLine,
            checked: selection?.checked,
          })}
          style={contentStyle}
        >
          {selection && (
            <span className="relative z-10 -my-1.5 -ml-3 flex self-center">
              <Checkbox
                touchTarget
                checked={selection.checked}
                onChange={selection.onChange}
                aria-label={selection.label}
              />
            </span>
          )}
          {leading}
          <div className="min-w-0 flex-1 self-center">
            {aside ? (
              // A fact that leaves the name under half the row goes below it.
              <div className="flex flex-wrap items-baseline justify-end gap-x-2">
                <div className="min-w-[50%] flex-1">{nameLine}</div>
                <span className="shrink-0 text-xs text-on-muted">{aside}</span>
              </div>
            ) : (
              nameLine
            )}
            {badges ? (
              // An amount that leaves the quiet lines too little room goes under
              // them, rather than breaking inside its currency.
              <div className="flex flex-wrap items-start justify-end gap-x-2">
                <div className="min-w-20 flex-1">{children}</div>
                <RowAmount
                  value={value}
                  subValue={subValue}
                  className="max-w-full"
                />
              </div>
            ) : (
              children
            )}
            {footer}
          </div>
          {!badges && (
            <RowAmount
              value={value}
              subValue={subValue}
              className="max-w-[45%]"
            />
          )}
          {action && (
            <div className="relative z-10 shrink-0 self-center">{action}</div>
          )}
          {expanded !== undefined && !action && !aside && (
            <ChevronRight
              size={16}
              aria-hidden="true"
              className={cn(
                "shrink-0 self-center text-on-muted transition-transform",
                expanded && "rotate-90",
              )}
            />
          )}
          {below && (
            <div className="w-full text-xs text-on-secondary">{below}</div>
          )}
        </div>
        {expanded && panel && <div className="px-3 pb-3">{panel}</div>}
      </li>
    );
  },
);

function RowAmount({
  value,
  subValue,
  className,
}: Pick<PhoneListRowProps, "value" | "subValue" | "className">) {
  if (!value && !subValue) return null;
  return (
    <div className={cn("shrink-0 self-center text-right", className)}>
      {value && (
        <div className="break-words text-sm font-medium tabular-nums text-on">
          {value}
        </div>
      )}
      {subValue && <div className="text-xs text-on-muted">{subValue}</div>}
    </div>
  );
}
