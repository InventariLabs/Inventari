import * as React from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import {
  FilterChip,
  SearchField,
  type ListControlBarSearchProps,
  type ListControlBarSecondaryFilter,
} from "@/components/ui/ListControlBar";
import { ScrollRow } from "@/components/ui/ScrollRow";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";

/*
 * A record list on a phone: the top that searches and filters it, and the
 * framed rows under that (UI_GUIDELINES §14.7). A page renders these below
 * `md:` in place of its `ListControlBar` and cards.
 */

export interface PhoneListTopProps {
  /** Left out where the list cannot be searched: the filter button then ends
   *  the line of chips, or the count line where there are none. */
  search?: ListControlBarSearchProps;
  /** The one sheet holding every filter and the sorting; a list with neither
   *  has a search field alone. */
  sheet?: {
    /** How many filters are on; the button shows it. */
    activeCount: number;
    /** Back to the list as it opens. */
    onClear: () => void;
    children: React.ReactNode;
  };
  /** For a list with no search and no chips, whose period or the like is worth a
   *  button: the filter button then leads the line in words, and this one
   *  follows it. It opens a sheet of its own. */
  shortcut?: {
    icon: React.ReactNode;
    /** What the sheet is about: its title, and read out before the value. */
    title: string;
    /** What is in force now, as the button says it. */
    value: string;
    active: boolean;
    onClear: () => void;
    children: React.ReactNode;
  };
  /** The one control at the end of that line. */
  end?: React.ReactNode;
  /** The few filters kept one tap away. */
  chips?: ListControlBarSecondaryFilter[];
  /** How many records there are, in words. */
  summary?: React.ReactNode;
  /** Records the list leaves out: the words to tap, and what the tap shows. */
  hidden?: { label: string; notice: React.ReactNode };
  /** The order in force, named at the end of the count line. */
  sortLabel?: string;
}

export function PhoneListTop({
  search,
  sheet,
  shortcut,
  end,
  chips,
  summary,
  hidden,
  sortLabel,
}: PhoneListTopProps) {
  const { t } = useTranslation("common");
  const chipRow = chips && chips.length > 0 && (
    <ScrollRow className="flex items-center gap-2">
      {chips.map((chip) => (
        <FilterChip key={chip.key} filter={chip} />
      ))}
    </ScrollRow>
  );
  const countLine = (
    <CountLine summary={summary} hidden={hidden} sortLabel={sortLabel} />
  );
  if (shortcut) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          {sheet && (
            <NamedSheetButton
              icon={<SlidersHorizontal size={16} aria-hidden="true" />}
              title={t("phoneList.filtersOnly")}
              active={sheet.activeCount > 0}
              onClear={sheet.onClear}
              content={sheet.children}
              data-testid="list-filters"
              className="shrink-0"
            >
              {t("phoneList.filtersOnly")}
              {sheet.activeCount > 0 && (
                <ActiveCount count={sheet.activeCount} />
              )}
            </NamedSheetButton>
          )}
          <NamedSheetButton
            icon={shortcut.icon}
            title={shortcut.title}
            active={shortcut.active}
            onClear={shortcut.onClear}
            content={shortcut.children}
            className="min-w-0"
          >
            <span className="truncate">
              <span className="sr-only">{shortcut.title}:</span>{" "}
              {shortcut.value}
            </span>
          </NamedSheetButton>
          {end && <div className="ml-auto shrink-0">{end}</div>}
        </div>
        {countLine}
      </div>
    );
  }
  if (!search && sheet) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">{chipRow || countLine}</div>
          <FilterSheetButton {...sheet} />
        </div>
        {chipRow && countLine}
      </div>
    );
  }
  return (
    // The arrow at the end of the chips reaches 6px above them.
    <div className="space-y-2.5">
      {search && (
        <div className="flex">
          <SearchField
            search={search}
            className={sheet ? "rounded-r-none" : undefined}
          />
          {sheet && <FilterSheetButton {...sheet} joined />}
        </div>
      )}
      {chipRow}
      {countLine}
    </div>
  );
}

/** The button at the end of the search field or of the chips, and its sheet. */
function FilterSheetButton({
  activeCount,
  onClear,
  children,
  joined = false,
}: NonNullable<PhoneListTopProps["sheet"]> & {
  /** Drawn as the end of the search field. */
  joined?: boolean;
}) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const title = t("phoneList.filters");
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="list-filters"
        className={cn(
          // The target runs on into the page margin, which holds nothing else.
          "hit-y after:-right-2.5 flex shrink-0 items-center justify-center border transition-colors",
          // As high as what it ends: the field, or the line of chips.
          joined
            ? "h-control w-control rounded-r-lg border-l-0"
            : "h-control-sm w-control-sm rounded-lg after:-left-1",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
          activeCount > 0
            ? "border-primary-500 bg-primary-50 text-on"
            : "border-border bg-surface-card text-on-secondary",
        )}
      >
        <SlidersHorizontal size={joined ? 16 : 14} aria-hidden="true" />
        <span className="sr-only">{title}</span>
        {activeCount > 0 && (
          <ActiveCount
            count={activeCount}
            className={cn(
              "absolute",
              // On the small button it would cover the icon.
              joined ? "right-1 top-1" : "-right-1 -top-1",
            )}
          />
        )}
      </button>
      <FilterSheet open={open} onClose={close} title={title} onClear={onClear}>
        {children}
      </FilterSheet>
    </>
  );
}

/** A button that says in words what it filters by, and its sheet. */
function NamedSheetButton({
  icon,
  title,
  active,
  onClear,
  content,
  children,
  className,
  ...props
}: {
  icon: React.ReactNode;
  title: string;
  active: boolean;
  onClear: () => void;
  content: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        leftIcon={icon}
        className={cn(
          "px-3",
          active && "border-primary-500 bg-primary-50 text-on",
          className,
        )}
        {...props}
      >
        {children}
      </Button>
      <FilterSheet open={open} onClose={close} title={title} onClear={onClear}>
        {content}
      </FilterSheet>
    </>
  );
}

function ActiveCount({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex h-4 min-w-4 items-center justify-center rounded-full bg-primary-700 px-1 text-[10px] font-medium text-white dark:bg-primary-800",
        className,
      )}
    >
      {count}
    </span>
  );
}

function FilterSheet({
  open,
  onClose,
  title,
  onClear,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  onClear: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation("common");
  return (
    <Sheet open={open} onClose={onClose} aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="space-y-4 p-5">{children}</SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="button" variant="outline" onClick={onClear}>
            {t("actions.clear")}
          </Button>
          <Button type="button" onClick={onClose}>
            {t("phoneList.show")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

function CountLine({
  summary,
  hidden,
  sortLabel,
}: Pick<PhoneListTopProps, "summary" | "hidden" | "sortLabel">) {
  const [shown, setShown] = useState(false);
  if (!summary && !hidden && !sortLabel) return null;
  return (
    <>
      <div className="flex items-center justify-between gap-3 text-xs text-on-secondary">
        <span className="min-w-0">
          {summary}
          {summary && hidden ? ", " : null}
          {hidden && (
            // The target runs past the line it is in: up to the reach of the
            // chips over it, and down into the gap before the list.
            <button
              type="button"
              aria-expanded={shown}
              onClick={() => setShown((v) => !v)}
              className="relative inline-flex min-w-touch items-center rounded underline underline-offset-2 after:absolute after:inset-x-0 after:-bottom-3 after:-top-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              {hidden.label}
            </button>
          )}
        </span>
        {sortLabel && <span className="shrink-0">{sortLabel}</span>}
      </div>
      {shown && hidden?.notice}
    </>
  );
}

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

/**
 * What a tap on the row does: `to` leads to the record's own screen, `onOpen`
 * does anything else. A record with neither has a plain name.
 */
type PhoneListRowTarget =
  { to?: string; onOpen?: never } | { to?: never; onOpen?: () => void };

export type PhoneListRowProps = Omit<
  React.LiHTMLAttributes<HTMLLIElement>,
  "title" | "value"
> &
  PhoneListRowTarget & {
    /** The record's name: the row's link or button, stretched over the row. */
    title: React.ReactNode;
    /**
     * What stands beside the name. The name's line then runs the row's width, so
     * that a long status word stays beside it, and the value stands beside the
     * quiet lines alone.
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
    /** What a swipe uncovers, and how far the row has moved over it. */
    underlay?: React.ReactNode;
    contentStyle?: React.CSSProperties;
  };

const ROW_TARGET =
  "min-h-6 max-w-full rounded text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary-500";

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

export function PhoneListRow({
  title,
  to,
  onOpen,
  badges,
  aside,
  children,
  footer,
  value,
  subValue,
  action,
  leading,
  selection,
  expanded,
  panel,
  underlay,
  contentStyle,
  className,
  ...props
}: PhoneListRowProps) {
  const nameLine = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {/* The name is the row's button (§2.3a): its overlay covers the
                row, and the checkbox and the action stand above it. */}
      <h3 className="flex min-w-0 text-sm font-semibold text-on">
        <RowName
          to={selection ? undefined : to}
          onOpen={to && selection ? selection.onChange : onOpen}
          expanded={expanded}
        >
          {title}
        </RowName>
      </h3>
      {badges}
    </div>
  );
  return (
    <li
      className={cn(
        // The divider starts where the text does and runs to the frame.
        "relative before:absolute before:left-3 before:right-0 before:top-0 before:z-10 before:h-px before:bg-border first:before:hidden",
        className,
      )}
      {...props}
    >
      {underlay}
      <div
        className={cn(
          "relative flex items-start gap-2 px-3 py-1.5",
          // In a row a status is a word beside the name, not a capital label.
          "[&_[data-slot=badge]]:text-xs [&_[data-slot=badge]]:normal-case [&_[data-slot=badge]]:tracking-normal",
          selection?.checked ? "bg-primary-50" : "bg-surface-card",
        )}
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
            <div className="flex items-baseline gap-2">
              <div className="min-w-0 flex-1">{nameLine}</div>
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
      </div>
      {expanded && panel && <div className="px-3 pb-3">{panel}</div>}
    </li>
  );
}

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
