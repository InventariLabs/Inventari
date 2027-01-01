import * as React from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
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
 * A record list on a phone: search and filters, then framed rows (UI_GUIDELINES
 * §14.7). Rendered below `md:` in place of `ListControlBar` and cards.
 */

// The rows stand in a file of their own: a page without an account draws them,
// and would otherwise download the search bar with them.
export {
  PhoneList,
  PhoneListRow,
  type PhoneListRowProps,
} from "@/components/ui/PhoneListRow";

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
  /** The order in force, named at the end of the count line; only beside a
   *  `summary`, as there is no list to order without one. */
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
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
  // A count of 0 is still a count; none at all means no list.
  const order = summary !== undefined && sortLabel;
  if (!summary && !hidden && !order) return null;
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
              className="relative inline-flex min-w-touch items-center rounded underline underline-offset-2 after:absolute after:inset-x-0 after:-bottom-3 after:-top-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {hidden.label}
            </button>
          )}
        </span>
        {order && <span className="shrink-0">{order}</span>}
      </div>
      {shown && hidden?.notice}
    </>
  );
}
