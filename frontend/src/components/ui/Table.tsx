import type { TableHTMLAttributes, ThHTMLAttributes } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

interface TableProps extends TableHTMLAttributes<HTMLTableElement> {
  /** What the table lists, said to a screen reader; not drawn. */
  caption: string;
}

/** A list of records as a table (UI_GUIDELINES §14.1), named by its caption. */
export function Table({ caption, className, children, ...props }: TableProps) {
  return (
    <table className={cn("w-full text-sm", className)} {...props}>
      <caption className="sr-only">{caption}</caption>
      {children}
    </table>
  );
}

export type SortOrder = "asc" | "desc";

interface ThProps extends Omit<
  ThHTMLAttributes<HTMLTableCellElement>,
  "scope"
> {
  /** Set on the column the list is ordered by, and on no other. */
  sort?: SortOrder;
  /** Makes the heading a button that orders the list by this column. */
  onSort?: () => void;
  /** The button's name, where the heading's own words do not say enough. */
  sortLabel?: string;
}

/** A column heading: the one header style, its scope and its sort state. */
export function Th({
  sort,
  onSort,
  sortLabel,
  className,
  children,
  ...props
}: ThProps) {
  const Arrow = sort === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={
        sort ? (sort === "asc" ? "ascending" : "descending") : undefined
      }
      className={cn(
        "px-4 py-2.5 text-left align-middle text-xs font-medium uppercase tracking-wider text-on-secondary bg-surface-raised border-b border-border",
        className,
      )}
      {...props}
    >
      {onSort ? (
        <Button
          type="button"
          variant="ghost"
          size="contentSm"
          onClick={onSort}
          aria-label={sortLabel}
          // Takes the cell's padding back, so a sortable heading is a full
          // touch target without making the header band taller than its text.
          className="-my-2.5 min-h-touch md:min-h-10 touch:min-w-touch px-0 gap-1 uppercase tracking-wider text-on-secondary hover:text-on hover:bg-transparent active:bg-transparent"
        >
          {children}
          {sort && <Arrow size={12} aria-hidden="true" />}
        </Button>
      ) : (
        children
      )}
    </th>
  );
}
