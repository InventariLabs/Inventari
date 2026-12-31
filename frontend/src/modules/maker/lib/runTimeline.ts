import { differenceInCalendarDays, parseISO } from "date-fns";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** One entry of how a run was made: what went in, a step, or what came out. */
export interface TimelineEntry {
  key: string;
  kind: "start" | "step" | "finish";
  /** A step's own words. */
  text?: string;
  day: string | null;
  done: boolean;
  /** Whole days from this step to the next one, where both have a day. */
  tookDays: number | null;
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
 * How a closed run was made, first to last: the start where it took its
 * ingredients, its steps, and the finish where it made something. Nothing is
 * filled in for what the run does not hold.
 */
export function runTimeline(order: ProductionOrder): TimelineEntry[] {
  const plain = { tookDays: null, recipeMinutes: null, done: true };
  const entries: TimelineEntry[] = [];
  if (order.started_on || (order.lines ?? []).length > 0) {
    entries.push({
      ...plain,
      key: "start",
      kind: "start",
      day: startDay(order),
    });
  }
  (order.steps ?? []).forEach((step, index) => {
    const recipe = Number(step.minutes ?? 0) + Number(step.wait_minutes ?? 0);
    entries.push({
      key: `step-${index}`,
      kind: "step",
      text: step.text ?? "",
      day: step.done_on ?? null,
      done: Boolean(step.done_on),
      tookDays: null,
      recipeMinutes: recipe > 0 ? recipe : null,
    });
  });
  const finished = finishDay(order);
  if (finished && order.actual_qty) {
    entries.push({ ...plain, key: "finish", kind: "finish", day: finished });
  }
  return entries.map((entry, index) => {
    const next = entries[index + 1];
    if (entry.kind !== "step" || !entry.day || !next?.day) return entry;
    const days = differenceInCalendarDays(
      parseISO(next.day),
      parseISO(entry.day),
    );
    return days >= 0 ? { ...entry, tookDays: days } : entry;
  });
}
