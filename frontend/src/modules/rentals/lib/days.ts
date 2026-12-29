/**
 * Calendar days (`yyyy-MM-dd`) as the reader writes them. A day has no time of day,
 * so it is formatted in UTC and no time zone can move it. The public page uses this
 * too, so it imports nothing of the application.
 */

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** "Tue 5/1": one day, short. */
function shortDay(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, {
    weekday: "short",
    day: "numeric",
    month: "numeric",
    timeZone: "UTC",
  }).format(utc(day));
}

/** "Tue 5/1 – Fri 8/1", or the one day. */
export function dayRange(start: string, end: string, language: string): string {
  return start === end
    ? shortDay(start, language)
    : `${shortDay(start, language)} – ${shortDay(end, language)}`;
}

/** "5 January". */
export function longDay(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(utc(day));
}

/** "5–8 January". */
export function longRange(
  start: string,
  end: string,
  language: string,
): string {
  return new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).formatRange(utc(start), utc(end));
}

/** How many days a rental from one day to another is charged for. */
export function chargedDays(start: string, end: string): number {
  return Math.max(
    1,
    Math.round((utc(end).getTime() - utc(start).getTime()) / 86_400_000),
  );
}

/** Add days to a `yyyy-MM-dd` value. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/** Monday of the week *date* falls in, as `yyyy-MM-dd`. */
export function startOfWeek(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  const weekday = (value.getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
}

export function daysBetween(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDays(start, index));
}
