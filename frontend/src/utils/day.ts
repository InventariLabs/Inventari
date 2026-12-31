import { format, isValid, parseISO } from "date-fns";

/** A day as a date field holds it: `yyyy-MM-dd`. */
export const isoDay = (day: Date) => format(day, "yyyy-MM-dd");

export function parseDay(value: string): Date | null {
  if (!value) return null;
  const parsed = parseISO(value);
  return isValid(parsed) ? parsed : null;
}

/** Today in the user's own timezone. `toISOString()` would answer with UTC,
 * which is yesterday for anyone east of Greenwich after midnight. */
export function today(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
