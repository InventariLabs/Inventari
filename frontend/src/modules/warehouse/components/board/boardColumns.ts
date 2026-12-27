import type { WorkItem } from "@/modules/warehouse/types";

/** Left to right; the values are the work item states themselves. */
export const COLUMN_STATES = ["todo", "in_progress", "done"] as const;
export type ColumnState = (typeof COLUMN_STATES)[number];

/** Everybody's cards, nobody's, or those of the person with this id. */
export type PersonFilter = "all" | "none" | string;

export const ALL_PEOPLE = "all";
export const NOBODY = "none";

/** The server's `assignee` filter for the chosen chip. */
export function assigneeParam(person: PersonFilter): string | undefined {
  return person === ALL_PEOPLE
    ? undefined
    : person === NOBODY
      ? "none"
      : person;
}

/**
 * The start of the reader's calendar day, where "Done today" begins. The
 * browser says it, as the server cannot know the reader's time zone.
 */
export function startOfDayIso(now: Date): string {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).toISOString();
}

/**
 * The progress of a card under way; `null` where the card has no lines to
 * count.
 */
export function progressPercent(item: WorkItem): number | null {
  const total = Number(item.count ?? 0);
  if (item.state !== "in_progress" || item.lines_done == null || total <= 0) {
    return null;
  }
  return Math.min(100, Math.round((item.lines_done / total) * 100));
}

export function splitDuration(seconds: number): {
  hours: number;
  minutes: number;
} {
  const totalMinutes = Math.round(seconds / 60);
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}
