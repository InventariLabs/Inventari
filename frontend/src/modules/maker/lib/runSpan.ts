import { addMinutes, format, parseISO } from "date-fns";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** The days a started batch takes, first and last, as `yyyy-MM-dd`. */
export interface RunSpan {
  start: string;
  end: string;
  /** The last day it waits on, when that is after today; otherwise null. */
  waitsUntil: string | null;
}

const day = (date: Date) => format(date, "yyyy-MM-dd");

const readyAt = (
  doneOn: string,
  waitMinutes: string | number | null | undefined,
) => addMinutes(parseISO(doneOn), Number(waitMinutes ?? 0));

/** The day a step done on *doneOn* is through its wait, as `yyyy-MM-dd`. */
export function waitEndDay(doneOn: string, waitMinutes: string | number) {
  return day(readyAt(doneOn, waitMinutes));
}

/**
 * From the day a batch started to the day its steps are through. A step ticked
 * off waits from the day it was done; the steps ahead follow one another from
 * the latest day known, each taking its work and its wait. A batch whose steps
 * state no time lasts until today, since it is still in progress.
 */
export function runSpan(order: ProductionOrder, today: string): RunSpan {
  const start = order.started_on ?? order.production_date ?? today;
  const steps = order.steps ?? [];
  const done = steps
    .map((step) => step.done_on)
    .filter((on): on is string => Boolean(on));
  let cursor = parseISO([start, ...done].sort().at(-1) ?? start);
  let end = cursor;
  for (const step of steps) {
    const wait = Number(step.wait_minutes ?? 0);
    if (step.done_on) {
      const ready = readyAt(step.done_on, wait);
      if (ready > end) end = ready;
      continue;
    }
    cursor = addMinutes(cursor, Number(step.minutes ?? 0) + wait);
    if (cursor > end) end = cursor;
  }
  const last = day(end);
  return {
    start,
    end: last > today ? last : today,
    waitsUntil: last > today ? last : null,
  };
}
