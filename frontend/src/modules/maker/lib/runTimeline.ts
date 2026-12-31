import { differenceInCalendarDays, parseISO } from "date-fns";
import { instantToZonedWall, zonedWallTimeToInstant } from "@/utils/formatters";
import type { ProductionOrder } from "@/modules/maker/types/maker";

type RunStep = NonNullable<ProductionOrder["steps"]>[number] & {
  /** The time of `done_on` on the organization's clock, where one is kept. */
  done_time?: string | null;
};

const DAY_MINUTES = 1440;

/** One entry of how a run was made: what went in, a step, or what came out. */
export interface TimelineEntry {
  key: string;
  kind: "start" | "step" | "finish";
  /** A step's own words. */
  text?: string;
  day: string | null;
  /** "18:20" on the organization's clock, where the run keeps one. */
  time: string | null;
  done: boolean;
  /**
   * From this step to the next one, where both have a day: to the minute where
   * both have a time too, otherwise in whole days.
   */
  tookMinutes: number | null;
  /** The work and the wait the recipe gives the step. */
  recipeMinutes: number | null;
}

/** The day a run that made something was finished. */
export function finishDay(order: ProductionOrder): string | null {
  if (order.status !== "COMPLETED" && order.status !== "REVERSED") return null;
  return order.production_date ?? order.completed_at?.slice(0, 10) ?? null;
}

/**
 * The day a run began: the day it was started, or, for a run recorded in one
 * go, the day it was finished.
 */
export function startDay(order: ProductionOrder): string | null {
  return order.started_on ?? finishDay(order);
}

/**
 * The time a run was finished. A run recorded in one go, or closed on another
 * day than it was made, keeps only when it was typed in.
 */
function finishTime(
  order: ProductionOrder,
  timezone: string | undefined,
): string | null {
  if (!order.started_on || !order.completed_at || !timezone) return null;
  const closed = instantToZonedWall(order.completed_at, timezone);
  return closed.date === finishDay(order) ? closed.time : null;
}

/** "18:20" of a time written with or without its seconds. */
const clockTime = (time: string | null | undefined): string | null =>
  /^\d{2}:\d{2}/.exec(time ?? "")?.[0] ?? null;

function minutesBetween(
  from: TimelineEntry,
  to: TimelineEntry | undefined,
  timezone: string | undefined,
): number | null {
  if (!from.day || !to?.day) return null;
  if (from.time && to.time) {
    const ms =
      zonedWallTimeToInstant(to.day, to.time, timezone).getTime() -
      zonedWallTimeToInstant(from.day, from.time, timezone).getTime();
    // Two steps ticked in the same minute time nothing.
    return ms > 0 ? ms / 60_000 : null;
  }
  const days = differenceInCalendarDays(parseISO(to.day), parseISO(from.day));
  return days >= 0 ? days * DAY_MINUTES : null;
}

/**
 * How a closed run was made, first to last: the start where it took its
 * ingredients, its steps, and the finish where it made something. Nothing is
 * filled in for what the run does not hold.
 */
export function runTimeline(
  order: ProductionOrder,
  timezone?: string,
): TimelineEntry[] {
  const plain = {
    time: null,
    tookMinutes: null,
    recipeMinutes: null,
    done: true,
  };
  const entries: TimelineEntry[] = [];
  if (order.started_on || (order.lines ?? []).length > 0) {
    entries.push({
      ...plain,
      key: "start",
      kind: "start",
      day: startDay(order),
    });
  }
  (order.steps ?? []).forEach((step: RunStep, index) => {
    const recipe = Number(step.minutes ?? 0) + Number(step.wait_minutes ?? 0);
    entries.push({
      key: `step-${index}`,
      kind: "step",
      text: step.text ?? "",
      day: step.done_on ?? null,
      time: step.done_on ? clockTime(step.done_time) : null,
      done: Boolean(step.done_on),
      tookMinutes: null,
      recipeMinutes: recipe > 0 ? recipe : null,
    });
  });
  const finished = finishDay(order);
  if (finished && order.actual_qty) {
    entries.push({
      ...plain,
      key: "finish",
      kind: "finish",
      day: finished,
      time: finishTime(order, timezone),
    });
  }
  return entries.map((entry, index) =>
    entry.kind === "step"
      ? {
          ...entry,
          tookMinutes: minutesBetween(entry, entries[index + 1], timezone),
        }
      : entry,
  );
}
