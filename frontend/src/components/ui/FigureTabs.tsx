import type { ReactNode } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { STAT_TONE, type StatTone } from "@/components/ui/StatStrip";
import { cn } from "@/lib/utils";

export interface FigureTab {
  key: string;
  label: string;
  /** The figure itself; a dash while the number is not known. */
  value: ReactNode;
  tone?: StatTone;
  /** One line under the figure: what it counts, what it leaves out. */
  note?: ReactNode;
}

export interface FigureLink {
  label: string;
  value: ReactNode;
  tone?: StatTone;
  note?: ReactNode;
  /** The page the figure opens: its cell is a link, not a tab. */
  href: string;
}

interface FigureTabsProps {
  /** Names the group of figures for a screen reader. */
  label: string;
  tabs: readonly FigureTab[];
  value: string;
  onValueChange: (key: string) => void;
  /** A figure that opens a page rather than a list: the last cell of the strip. */
  link?: FigureLink;
  /** The list of the selected figure. */
  children: ReactNode;
  className?: string;
}

const CELL = "flex flex-col gap-1 px-5 py-4 text-left";

function Figure({
  label,
  value,
  tone = "default",
  note,
  active = false,
}: Omit<FigureTab, "key"> & { active?: boolean }) {
  return (
    <>
      <span
        className={cn(
          "text-xs",
          active ? "font-medium text-on" : "text-on-muted",
        )}
      >
        {label}
      </span>
      <span
        className={cn(
          "text-xl font-semibold tabular-nums leading-tight",
          STAT_TONE[tone],
        )}
      >
        {value}
      </span>
      {/* Held at one line so cells with and without a note stay level. */}
      <span className="min-h-[1.125rem] text-xs text-on-secondary">{note}</span>
    </>
  );
}

/**
 * A strip of figures that is also the filter for the list under it: the
 * selected figure's rows are the card's one list, instead of a card per
 * list. A figure that opens a page instead takes the last cell as a link.
 * Arrow keys move between the tabs; the panel is named by the selected one.
 */
export function FigureTabs({
  label,
  tabs,
  value,
  onValueChange,
  link,
  children,
  className,
}: FigureTabsProps) {
  return (
    <Card className={cn("overflow-hidden p-0", className)}>
      <TabsPrimitive.Root value={value} onValueChange={onValueChange}>
        <div className="flex flex-col border-b border-border sm:flex-row">
          <TabsPrimitive.List
            aria-label={label}
            className="grid grid-cols-3 divide-x divide-border sm:flex sm:flex-[3]"
          >
            {tabs.map((tab) => (
              <TabsPrimitive.Trigger
                key={tab.key}
                value={tab.key}
                className={cn(
                  CELL,
                  "group relative min-w-0 transition-colors hover:bg-surface-raised sm:flex-1",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500",
                  "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5",
                  "data-[state=active]:after:bg-primary-600",
                )}
              >
                <Figure
                  label={tab.label}
                  value={tab.value}
                  tone={tab.tone}
                  note={tab.note}
                  active={value === tab.key}
                />
              </TabsPrimitive.Trigger>
            ))}
          </TabsPrimitive.List>
          {link && (
            <Link
              to={link.href}
              className={cn(
                CELL,
                "group relative border-t border-border transition-colors hover:bg-surface-raised sm:flex-1 sm:border-l sm:border-t-0",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500",
              )}
            >
              <Figure
                label={link.label}
                value={link.value}
                tone={link.tone}
                note={link.note}
              />
              {/* The cell opens a page, not a list: the arrow says so. */}
              <ArrowRight
                size={14}
                aria-hidden="true"
                className="absolute right-4 top-4 text-on-muted transition-transform group-hover:translate-x-0.5"
              />
            </Link>
          )}
        </div>
        <TabsPrimitive.Content
          value={value}
          className="focus-visible:outline-none"
        >
          {children}
        </TabsPrimitive.Content>
      </TabsPrimitive.Root>
    </Card>
  );
}
