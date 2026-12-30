/**
 * Turns a day (`yyyy-MM-dd`) and a time (`HH:mm`) into the instant the server stores,
 * and back, on the organization's clock, which the "today" view and the overdue rule
 * use too.
 */

import { instantToZonedWall, zonedWallTimeToInstant } from "@/module-sdk";

/** `2026-12-01` + `09:00` on the organization's clock → an ISO instant. */
export function wallTimeToIso(
  date: string,
  time: string,
  timeZone?: string,
): string {
  return zonedWallTimeToInstant(date, time, timeZone).toISOString();
}

/** An ISO instant → `{ date: 'yyyy-MM-dd', time: 'HH:mm' }` on that clock. */
export function isoToWall(
  iso: string,
  timeZone?: string,
): { date: string; time: string } {
  return instantToZonedWall(iso, timeZone);
}

/** The date of an instant on the wall clock, as `yyyy-MM-dd`. */
export function isoDate(iso: string, timeZone?: string): string {
  return isoToWall(iso, timeZone).date;
}

// Plain day arithmetic, in the file the public page can import too.
export { addDays, daysBetween, startOfWeek } from "./days";
