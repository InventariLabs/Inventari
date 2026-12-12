import type { ReportPeriod } from "../api/sales";

/** The value of the choice that covers the last twelve months up to today. */
export const LAST_TWELVE = "year";

function isoDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The twelve calendar months ending with the current one, newest first. */
export function recentMonths(today: Date): { value: string; first: Date }[] {
  return Array.from({ length: 12 }, (_, back) => {
    const first = new Date(today.getFullYear(), today.getMonth() - back, 1);
    return { value: isoDay(first).slice(0, 7), first };
  });
}

/** The days a choice covers: a month ("2026-11"), or `LAST_TWELVE`. */
export function periodOf(choice: string, today: Date): ReportPeriod {
  if (choice === LAST_TWELVE) {
    const first = new Date(today.getFullYear(), today.getMonth() - 11, 1);
    return { date_from: isoDay(first), date_to: isoDay(today) };
  }
  const [year, month] = choice.split("-").map(Number);
  return {
    date_from: isoDay(new Date(year, month - 1, 1)),
    date_to: isoDay(new Date(year, month, 0)),
  };
}
