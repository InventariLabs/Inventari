import { addMinutes, format, max, parseISO } from "date-fns";

const DAY_MINUTES = 1440;

/** A moment on the organization's clock; no time where only the day is known. */
export interface Moment {
  day: string;
  /** "18:20". */
  time: string | null;
}

export interface ScheduleStep {
  minutes?: string | number | null;
  wait_minutes?: string | number | null;
  done_on?: string | null;
  done_time?: string | null;
}

export interface RunSchedule {
  /** When each step still ahead falls; null for one that is done. */
  steps: (Moment | null)[];
  /** When the steps are through and the output can be weighed. */
  finish: Moment;
  /** Until when the next step waits; null when it can be done now. */
  waitsUntil: Moment | null;
}

const clock = (moment: Moment): Date =>
  parseISO(`${moment.day}T${moment.time?.slice(0, 5) ?? "00:00"}`);

const moment = (date: Date, timed: boolean): Moment => ({
  day: format(date, "yyyy-MM-dd"),
  time: timed ? format(date, "HH:mm") : null,
});

/**
 * When the wait after a step that was done is over; null for a step with none.
 * A time of day is read only for a wait under a day.
 */
export function waitEnd(step: ScheduleStep): Moment | null {
  const wait = Number(step.wait_minutes ?? 0);
  if (!step.done_on || wait <= 0) return null;
  const end = addMinutes(
    clock({ day: step.done_on, time: step.done_time ?? null }),
    wait,
  );
  return moment(end, Boolean(step.done_time) && wait < DAY_MINUTES);
}

/** Whether a moment is still ahead of *now*. */
export function isAhead(end: Moment, now: Moment): boolean {
  return clock({ ...end, time: end.time ?? "00:00" }) > clock(now);
}

/** Until when the steps already done keep the next one waiting. */
function readyAfter(steps: ScheduleStep[]): Date | null {
  const ready = steps.flatMap((step) =>
    step.done_on
      ? [
          addMinutes(
            clock({ day: step.done_on, time: step.done_time ?? null }),
            Number(step.wait_minutes ?? 0),
          ),
        ]
      : [],
  );
  return ready.length > 0 ? max(ready) : null;
}

/**
 * When the steps still ahead fall, counted from *now* and from what was really
 * done: each step takes its work and its wait. A clock time is given only while
 * everything left fits in a day; over several days a time of day would be a
 * guess.
 */
export function runSchedule(steps: ScheduleStep[], now: Moment): RunSchedule {
  const start = clock(now);
  const ready = readyAfter(steps);
  let cursor = ready && ready > start ? ready : start;
  const ahead = steps.map((step) => {
    if (step.done_on) return null;
    const falls = cursor;
    cursor = addMinutes(
      cursor,
      Number(step.minutes ?? 0) + Number(step.wait_minutes ?? 0),
    );
    return falls;
  });
  const timed =
    now.time !== null &&
    (cursor.getTime() - start.getTime()) / 60_000 < DAY_MINUTES;
  // A wait that ends within a day is read to the hour even in a long run.
  const waitTimed =
    now.time !== null &&
    ready !== null &&
    (ready.getTime() - start.getTime()) / 60_000 < DAY_MINUTES;
  return {
    steps: ahead.map((falls) => falls && moment(falls, timed)),
    finish: moment(cursor, timed),
    waitsUntil: ready && ready > start ? moment(ready, waitTimed) : null,
  };
}
