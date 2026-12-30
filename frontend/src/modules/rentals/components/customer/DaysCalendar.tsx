import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button, Card, cn } from "@/module-public-sdk";

import { addDays, daysBetween, longDay, startOfWeek } from "../../lib/days";

/** The first day of the month *count* months from the month of *day*. */
function monthFrom(day: string, count: number): string {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + count, 1))
    .toISOString()
    .slice(0, 10);
}

/**
 * One month of a thing: taken days struck out, the chosen days filled. The first
 * press picks the pick-up day, the next one the return.
 */
export function DaysCalendar({
  month,
  onMonth,
  today,
  taken,
  start,
  end,
  onDays,
}: {
  /** The first day of the month shown. */
  month: string;
  onMonth: (month: string) => void;
  today: string;
  taken: string[];
  start: string;
  end: string;
  onDays: (start: string, end: string) => void;
}) {
  const { t, i18n } = useTranslation("rentals");
  const [returning, setReturning] = useState(false);
  const next = monthFrom(month, 1);
  const first = startOfWeek(month);
  const count =
    Math.ceil(
      (Date.parse(next) - Date.parse(first)) / (7 * 24 * 60 * 60 * 1000),
    ) * 7;
  const days = daysBetween(first, count);
  const title = new Intl.DateTimeFormat(i18n.language, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}T00:00:00Z`));
  const weekday = new Intl.DateTimeFormat(i18n.language, {
    weekday: "short",
    timeZone: "UTC",
  });

  function pick(day: string) {
    if (returning && day >= start) {
      onDays(start, day);
      setReturning(false);
    } else {
      onDays(day, addDays(day, 1));
      setReturning(true);
    }
  }

  return (
    <Card className="flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("catalogue.previousMonth")}
          disabled={month <= today}
          onClick={() => onMonth(monthFrom(month, -1))}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <p aria-live="polite" className="m-0 text-sm font-semibold">
          {title}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("catalogue.nextMonth")}
          onClick={() => onMonth(next)}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-on-muted">
        {days.slice(0, 7).map((day) => (
          <span key={day} aria-hidden>
            {weekday.format(new Date(`${day}T00:00:00Z`))}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          if (day < month || day >= next) return <span key={day} />;
          const busy = taken.includes(day);
          const chosen = day >= start && day <= end;
          return (
            <Button
              key={day}
              type="button"
              variant={chosen ? "primary" : "outline"}
              size="sm"
              aria-pressed={chosen}
              aria-label={
                busy
                  ? t("catalogue.takenDay", {
                      day: longDay(day, i18n.language),
                    })
                  : longDay(day, i18n.language)
              }
              disabled={day < today || busy}
              className={cn("px-0 tabular-nums", busy && "line-through")}
              onClick={() => pick(day)}
            >
              {Number(day.slice(8))}
            </Button>
          );
        })}
      </div>
      <p className="m-0 text-xs text-on-muted">{t("catalogue.calendarHint")}</p>
    </Card>
  );
}
