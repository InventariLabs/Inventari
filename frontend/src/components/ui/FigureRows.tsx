import { Link } from "react-router-dom";
import {
  SEVERITY_DOT,
  SEVERITY_TEXT,
  type AttentionSeverity,
} from "@/components/ui/AttentionCard";
import { cn } from "@/lib/utils";

export interface FigureRow {
  id: string;
  /** Picks the dot and the colour of `reason`. */
  severity: AttentionSeverity;
  /** The record's name — the row's link. */
  title: string;
  /** Why it is listed: "warranty ends in 15 days". */
  reason?: string;
  /** Where it is, or who holds it. */
  where?: string;
  /** A date that belongs to the row, set against the right edge. */
  when?: string;
  href: string;
}

/**
 * The rows under a figure strip: a dot, the record, why it is listed, where
 * it is and since when. Above `sm` the parts line up in columns; below it the
 * reason, place and date drop under the name, none of them hidden.
 */
export function FigureRows({ rows }: { rows: readonly FigureRow[] }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={row.id} className="flex items-start gap-3 px-5 py-2.5">
          <span
            aria-hidden="true"
            className={cn(
              // Level with the first line of the name, whose link is taller on a
              // phone (the touch target) than from `md` up.
              "mt-7 h-2 w-2 shrink-0 rounded-full md:mt-2.5",
              SEVERITY_DOT[row.severity],
            )}
          />
          <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
            <Link
              to={row.href}
              // A unit's title is its name and its serial; a cut one still
              // reads in full on hover.
              title={row.title}
              className="block truncate py-3 text-sm font-semibold text-on hover:underline sm:w-72 sm:shrink-0 md:py-1 lg:w-96"
            >
              {row.title}
            </Link>
            <div className="flex flex-wrap gap-x-3 text-xs sm:contents">
              {/* Kept even when empty, so the place stays in its column. */}
              <span
                className={cn(
                  "sm:w-52 sm:shrink-0",
                  row.reason ? SEVERITY_TEXT[row.severity] : "hidden sm:block",
                )}
              >
                {row.reason}
              </span>
              {row.where && (
                <span className="min-w-0 text-on-secondary sm:flex-1 sm:truncate">
                  {row.where}
                </span>
              )}
              {row.when && (
                <span className="text-on-muted tabular-nums sm:ml-auto sm:w-28 sm:shrink-0 sm:text-right">
                  {row.when}
                </span>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
