import type { Booking, Charges } from "../api/rentals";
import { addDays, isoDate, wallTimeToIso } from "./datetime";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The widest a booking is drawn day by day; past it a column holds whole weeks. */
const MAX_DAY_COLUMNS = 18;
const MAX_WEEK_COLUMNS = 14;
/** How far ahead of the hand-out the axis still starts today. */
const SOON_DAYS = 3;

type Period = NonNullable<Charges["lines"][number]["periods"]>[number];

const UNIT_MS: Record<Period["unit"], number> = {
  month: 30 * DAY_MS,
  week: 7 * DAY_MS,
  day: DAY_MS,
  further_day: DAY_MS,
  hour: DAY_MS / 24,
};

export interface Axis {
  startMs: number;
  endMs: number;
  /** Days in one column: 1, or a whole number of weeks. */
  step: number;
  /** The first day of each column. */
  days: string[];
}

/** Where an instant stands between two others, in percent. */
export function percentBetween(ms: number, startMs: number, endMs: number) {
  return ((ms - startMs) / (endMs - startMs)) * 100;
}

function daysApart(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

const outUnits = (booking: Booking) =>
  booking.lines.flatMap((line) => line.units ?? []);

/** The last moment the booking kept anything: its end, or a later return. */
function lastMoment(booking: Booking, now: number): number {
  const returns = outUnits(booking).map((unit) =>
    unit.returned_at ? Date.parse(unit.returned_at) : 0,
  );
  const held = booking.status === "PICKED_UP" ? now : 0;
  return Math.max(Date.parse(booking.ends_at), held, ...returns);
}

/** The days a booking is drawn on: its window, any delay, and a margin around them. */
export function bookingAxis(
  booking: Booking,
  now: number,
  timeZone?: string,
): Axis {
  const today = isoDate(new Date(now).toISOString(), timeZone);
  const pickup = isoDate(booking.starts_at, timeZone);
  const ahead = daysApart(today, pickup);
  const fromToday =
    booking.status === "RESERVED" && ahead > 0 && ahead <= SOON_DAYS;
  const first = fromToday ? today : addDays(pickup, -1);
  const last = isoDate(
    new Date(lastMoment(booking, now)).toISOString(),
    timeZone,
  );
  const count = daysApart(first, last) + 2;
  const weeks = Math.ceil(count / 7 / MAX_WEEK_COLUMNS);
  const step = count <= MAX_DAY_COLUMNS ? 1 : 7 * weeks;
  const columns = Math.ceil(count / step);
  const at = (day: string) => Date.parse(wallTimeToIso(day, "00:00", timeZone));
  return {
    startMs: at(first),
    endMs: at(addDays(first, columns * step)),
    step,
    days: Array.from({ length: columns }, (_, index) =>
      addDays(first, index * step),
    ),
  };
}

export interface PriceBar {
  startMs: number;
  endMs: number;
  /** Null for a rental drawn whole: it is worded as it was counted. */
  period: Period["unit"] | null;
  count: number;
  /** Null where the thing has no price. */
  amount: number | null;
}

/**
 * The bars a line's price is drawn as. Weeks and months stand apart, as do the days
 * after them; a rental counted in days or hours alone is one bar, and so are periods
 * shorter than a column. No bar passes the booking's end: a last period can be only
 * started.
 */
export function priceBars(
  booking: Booking,
  charged: Charges["lines"][number] | undefined,
  step: number,
): PriceBar[] {
  const startMs = Date.parse(booking.starts_at);
  const endMs = Date.parse(booking.ends_at);
  const periods = charged?.periods ?? [];
  const long = periods.some(
    (period) => period.unit === "week" || period.unit === "month",
  );
  if (!long) {
    const amount = charged?.amount == null ? null : Number(charged.amount);
    return [{ startMs, endMs, period: null, count: 1, amount }];
  }
  const bars: PriceBar[] = [];
  let cursor = startMs;
  for (const period of periods) {
    const length = UNIT_MS[period.unit];
    const together = length < step * DAY_MS ? period.count : 1;
    for (let drawn = 0; drawn < period.count; drawn += together) {
      bars.push({
        startMs: cursor,
        endMs: Math.min(cursor + together * length, endMs),
        period: period.unit,
        count: together,
        amount: together * Number(period.price),
      });
      cursor += together * length;
    }
  }
  return bars.filter((bar) => bar.endMs > bar.startMs);
}

export interface LateBar {
  startMs: number;
  endMs: number;
  /** Null where being late costs nothing. */
  amount: number | null;
  /** Set where every late unit is late by the same days at the same rate. */
  each: { days: number; perDay: number } | null;
}

/** A line's stretch past the end: up to its last return, or to now while it is out. */
export function lateBar(
  booking: Booking,
  line: Booking["lines"][number],
  now: number,
): LateBar | null {
  const startMs = Date.parse(booking.ends_at);
  const endMs = Math.max(
    ...(line.units ?? []).map((unit) =>
      unit.returned_at ? Date.parse(unit.returned_at) : now,
    ),
  );
  if (endMs <= startMs) return null;
  const fees = (booking.charges?.late_fee?.units ?? []).filter(
    (unit) => unit.line_id === line.id,
  );
  if (!fees.length) return { startMs, endMs, amount: null, each: null };
  const [first] = fees;
  const alike = fees.every(
    (fee) => fee.days === first.days && fee.per_day === first.per_day,
  );
  return {
    startMs,
    endMs,
    amount: fees.reduce((sum, fee) => sum + Number(fee.amount), 0),
    each: alike
      ? { days: first.days, perDay: Number(first.per_day) * fees.length }
      : null,
  };
}
