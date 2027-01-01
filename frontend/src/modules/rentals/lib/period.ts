/** The window a new booking is for, as days and times on the organization's clock. */
import type { RequestDetail } from "../api/customerPage";
import type { Booking } from "../api/rentals";
import { addDays, isoDate, isoToWall, wallTimeToIso } from "./datetime";

export type Period = {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
};

function todayPlus(days: number): string {
  const value = new Date();
  value.setDate(value.getDate() + days);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** Tomorrow morning for two days, back in the afternoon. */
export function defaultPeriod(): Period {
  return {
    startDate: todayPlus(1),
    startTime: "09:00",
    endDate: todayPlus(3),
    endTime: "16:00",
  };
}

/** A period of whole days from the pickup, back at the hour it was taken. */
function daysFrom(period: Period, startDate: string, days: number): Period {
  return {
    startDate,
    startTime: period.startTime,
    endDate: addDays(startDate, days),
    endTime: period.startTime,
  };
}

function weekend(period: Period): Period {
  const weekday = new Date(`${period.startDate}T00:00:00Z`).getUTCDay();
  // The Friday on or after the pickup, back on Monday.
  return daysFrom(period, addDays(period.startDate, (12 - weekday) % 7), 3);
}

export const PRESETS = [
  {
    key: "oneDay",
    of: (p: Period) => daysFrom(p, p.startDate, 1),
  },
  { key: "weekend", of: weekend },
  {
    key: "week",
    of: (p: Period) => daysFrom(p, p.startDate, 7),
  },
] as const;

export function samePeriod(a: Period, b: Period): boolean {
  return (
    a.startDate === b.startDate &&
    a.startTime === b.startTime &&
    a.endDate === b.endDate &&
    a.endTime === b.endTime
  );
}

/**
 * A day pressed on the strip. The first press moves the pickup and the second
 * sets the return; `picking` says the second is awaited.
 */
export function pickDay(
  period: Period,
  day: string,
  picking: boolean,
): { period: Period; picking: boolean } {
  const closes =
    period.startDate !== "" &&
    (day > period.startDate ||
      (day === period.startDate && period.endTime > period.startTime));
  if (picking && closes) {
    return { period: { ...period, endDate: day }, picking: false };
  }
  return {
    period: { ...period, startDate: day, endDate: addDays(day, 1) },
    picking: true,
  };
}

/** The window two instants stand for. */
export function periodOf(
  startsAt: string,
  endsAt: string,
  timezone?: string,
): Period {
  const start = isoToWall(startsAt, timezone);
  const end = isoToWall(endsAt, timezone);
  return {
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
  };
}

/** One week on from the booking, or tomorrow when that week has already passed. */
export function bookAgainPeriod(booking: Booking, timezone?: string): Period {
  const before = periodOf(booking.starts_at, booking.ends_at, timezone);
  const shiftedStart = addDays(before.startDate, 7);
  const shiftedStartAt = wallTimeToIso(
    shiftedStart,
    before.startTime,
    timezone,
  );
  if (new Date(shiftedStartAt).getTime() > Date.now()) {
    return {
      ...before,
      startDate: shiftedStart,
      endDate: addDays(before.endDate, 7),
    };
  }
  const duration =
    new Date(booking.ends_at).getTime() - new Date(booking.starts_at).getTime();
  const tomorrow = addDays(isoDate(new Date().toISOString(), timezone), 1);
  const nextStart = wallTimeToIso(tomorrow, before.startTime, timezone);
  const nextEnd = isoToWall(
    new Date(new Date(nextStart).getTime() + duration).toISOString(),
    timezone,
  );
  return {
    startDate: tomorrow,
    startTime: before.startTime,
    endDate: nextEnd.date,
    endTime: nextEnd.time,
  };
}

/** The days a request asks for: things come back at the hour they left. */
export function requestedPeriod({
  start_date,
  end_date,
}: Pick<RequestDetail, "start_date" | "end_date">): Period {
  return {
    startDate: start_date,
    startTime: "09:00",
    endDate: end_date,
    endTime: end_date > start_date ? "09:00" : "16:00",
  };
}
