import { forwardRef, useMemo } from "react";
import {
  addDays,
  addMonths,
  endOfMonth,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { cn } from "@/lib/utils";
import { formatLocale } from "@/utils/formatters";

const WEEKS = 6; // always six, so the panel never changes height
const DAYS = [0, 1, 2, 3, 4, 5, 6];

/** The weeks a calendar shows for the month of `day`, Monday first. */
export function calendarWeeks(day: Date): Date[][] {
  const start = startOfWeek(startOfMonth(day), { weekStartsOn: 1 });
  return Array.from({ length: WEEKS }, (_, week) =>
    DAYS.map((weekday) => addDays(start, week * 7 + weekday)),
  );
}

const MOVES: Record<string, (from: Date) => Date> = {
  ArrowLeft: (day) => addDays(day, -1),
  ArrowRight: (day) => addDays(day, 1),
  ArrowUp: (day) => addDays(day, -7),
  ArrowDown: (day) => addDays(day, 7),
  PageUp: (day) => addMonths(day, -1),
  PageDown: (day) => addMonths(day, 1),
  Home: startOfMonth,
  End: endOfMonth,
};

interface DateInputGridProps {
  id: string;
  label: string;
  weeks: Date[][];
  /** The day the keyboard stands on; its month is the one shown. */
  focusedDay: Date;
  selected: Date | null;
  today: Date;
  isRefused: (day: Date) => boolean;
  onMove: (day: Date) => void;
  onPick: (day: Date) => void;
}

/**
 * The days of the `DateInput` panel, one Tab stop: the focus stays on the grid
 * and `aria-activedescendant` names the day the keys have reached.
 */
export const DateInputGrid = forwardRef<HTMLDivElement, DateInputGridProps>(
  function DateInputGrid(
    {
      id,
      label,
      weeks,
      focusedDay,
      selected,
      today,
      isRefused,
      onMove,
      onPick,
    },
    ref,
  ) {
    const locale = formatLocale();
    const names = useMemo(
      () => ({
        day: new Intl.DateTimeFormat(locale, { dateStyle: "long" }),
        short: new Intl.DateTimeFormat(locale, { weekday: "short" }),
        long: new Intl.DateTimeFormat(locale, { weekday: "long" }),
      }),
      [locale],
    );
    const cellId = (day: Date) => `${id}-${format(day, "yyyy-MM-dd")}`;

    const handleKeyDown = (e: React.KeyboardEvent) => {
      const move = MOVES[e.key];
      if (move) onMove(move(focusedDay));
      else if (e.key === "Enter" || e.key === " ") onPick(focusedDay);
      else return;
      e.preventDefault();
    };

    return (
      <div
        ref={ref}
        role="grid"
        aria-label={label}
        aria-activedescendant={cellId(focusedDay)}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className="focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
      >
        <div role="row" className="grid grid-cols-7 mb-1">
          {weeks[0].map((day) => (
            <span
              key={day.getDay()}
              role="columnheader"
              aria-label={names.long.format(day)}
              className="text-[10px] font-medium uppercase text-on-secondary text-center py-1"
            >
              {names.short.format(day)}
            </span>
          ))}
        </div>
        <div role="rowgroup" className="grid gap-0.5">
          {weeks.map((week) => (
            <div
              key={week[0].toISOString()}
              role="row"
              className="grid grid-cols-7 gap-0.5"
            >
              {week.map((day) => {
                const refused = isRefused(day);
                const isSelected = selected ? isSameDay(day, selected) : false;
                const isFocused = isSameDay(day, focusedDay);
                const isToday = isSameDay(day, today);

                return (
                  <button
                    key={day.toISOString()}
                    id={cellId(day)}
                    type="button"
                    role="gridcell"
                    tabIndex={-1}
                    // 44px keeps the tap target within reach on a phone.
                    className={cn(
                      "h-touch w-full rounded-lg text-sm font-medium tabular-nums transition-colors",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-card",
                      isSameMonth(day, focusedDay)
                        ? "text-on"
                        : "text-on-muted",
                      refused && "opacity-40 cursor-not-allowed",
                      isToday && !isSelected && "ring-1 ring-primary-300",
                      isSelected
                        ? "bg-primary-700 text-white hover:bg-primary-800 dark:bg-primary-800 dark:hover:bg-primary-900"
                        : "hover:bg-surface-raised",
                      isFocused && !isSelected && "bg-surface-raised",
                    )}
                    aria-selected={isSelected}
                    // Announce today, which the ring only shows.
                    aria-current={isToday ? "date" : undefined}
                    // Not `disabled`: the keys pass over a refused day, and a
                    // reader hears that it is one.
                    aria-disabled={refused || undefined}
                    aria-label={names.day.format(day)}
                    onClick={() => onPick(day)}
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  },
);
