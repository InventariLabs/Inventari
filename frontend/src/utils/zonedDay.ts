import { endOfDay, parseISO, startOfDay } from "date-fns";

/**
 * The instant a form sends for a picked day.
 *
 * The backend reads arrivals through the organization's clock, so a day sent as
 * an instant in the browser's zone could land on the organization's next day
 * when it is east of the reader. The instant has to fall inside the
 * organization's day; the backend re-pins it to the end of that day.
 *
 * Noon, because a mid-day wall clock survives every DST shift.
 */

function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const byType: Record<string, string> = {};
  for (const part of parts) {
    byType[part.type] = part.value;
  }
  const asUTC = Date.UTC(
    Number(byType.year),
    Number(byType.month) - 1,
    Number(byType.day),
    Number(byType.hour) % 24,
    Number(byType.minute),
    Number(byType.second),
  );
  return asUTC - instant.getTime();
}

export function instantInsideDay(
  dayIso: string,
  timeZone: string | undefined,
): Date {
  const [year, month, day] = dayIso.split("-").map(Number);
  if (timeZone === undefined) {
    // The organization's zone is unknown while it loads: the browser's day, as
    // the read side falls back too.
    return new Date(year, month - 1, day, 12, 0, 0);
  }
  const naive = Date.UTC(year, month - 1, day, 12, 0, 0);
  const offset = zoneOffsetMs(new Date(naive), timeZone);
  const instant = new Date(naive - offset);
  // The first guess can land on the far side of a DST edge: correct once, with
  // the offset the corrected instant has.
  const corrected = zoneOffsetMs(instant, timeZone);
  return corrected === offset ? instant : new Date(naive - corrected);
}

/**
 * Today's date on the given zone's calendar, `YYYY-MM-DD`; an undefined zone is
 * the browser's. A date picker floors on the organization's today: on the
 * reader's it could offer a day the organization has already finished.
 */
export function todayInZone(timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * The ends of a range of picked days, as the instants a list filter sends. The
 * browser's day, since the lists print their timestamps on the browser's clock.
 */
export function dayRangeInstants(range: { since?: string; until?: string }): {
  since?: string;
  until?: string;
} {
  return {
    since: range.since && startOfDay(parseISO(range.since)).toISOString(),
    until: range.until && endOfDay(parseISO(range.until)).toISOString(),
  };
}
