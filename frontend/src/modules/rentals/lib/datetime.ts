/**
 * Turns a day (`yyyy-MM-dd`) and a time (`HH:mm`) into the instant the server stores,
 * and back, on the organization's clock, which the "today" view and the overdue rule
 * use too.
 */

import { instantToZonedWall, zonedWallTimeToInstant } from "@/module-sdk";

/**
 * `2026-12-01` + `09:00` on the organization's clock → an ISO instant. A day or a
 * time left empty names no instant: "", which a form must not send.
 */
export function wallTimeToIso(
  date: string,
  time: string,
  timeZone?: string,
): string {
  if (!date || !time) return "";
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

/**
 * How long a window is by that clock, in milliseconds: the same hour of the next day
 * is 24 hours on, also where the clock changed in between. Days are counted by this.
 */
export function clockLength(
  startsAt: string,
  endsAt: string,
  timeZone?: string,
): number {
  const read = (iso: string) => {
    const { date, time } = isoToWall(iso, timeZone);
    return Date.parse(`${date}T${time}Z`);
  };
  return read(endsAt) - read(startsAt);
}

// Plain day arithmetic, in the file the public page can import too.
export { addDays, daysBetween, startOfWeek } from "./days";
