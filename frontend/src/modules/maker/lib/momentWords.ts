import { addDays, format, parseISO } from "date-fns";
import type { TFunction } from "i18next";
import type { Moment } from "@/modules/maker/lib/runSchedule";
import { weekDay } from "@/modules/maker/lib/weekDay";

/** "today", "tomorrow" or "Thu, 07.01". */
export function dayWords(
  t: TFunction<"maker">,
  day: string,
  today: string,
  locale: string,
): string {
  if (day === today) return t("maker:making.today");
  if (day === format(addDays(parseISO(today), 1), "yyyy-MM-dd")) {
    return t("maker:making.tomorrow");
  }
  return weekDay(day, locale);
}

/**
 * A moment as a person says it: the day, and the time where one is known.
 * `estimate` marks a time that was counted rather than kept: "about 06:30".
 */
export function momentWords(
  t: TFunction<"maker">,
  { day, time }: Moment,
  today: string,
  locale: string,
  estimate = false,
): string {
  const words = dayWords(t, day, today, locale);
  if (!time) return words;
  const clock = time.slice(0, 5);
  return `${words}, ${estimate ? t("maker:making.about", { time: clock }) : clock}`;
}
