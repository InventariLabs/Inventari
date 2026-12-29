import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { formatDateInZone, useOrganizationTimezone } from "@/module-sdk";

import { DAY_MS } from "../lib/axis";
import { isoDate, isoToWall } from "../lib/datetime";

/** Past half a year a day without its year could be read as the wrong one. */
const SAME_YEAR_DAYS = 180;

/** A booking's moments in words, all on the organization's clock. */
export function useBookingDates() {
  const { i18n } = useTranslation("rentals");
  const timeZone = useOrganizationTimezone();
  const language = i18n.language;
  return useMemo(() => {
    const day = (at: string) =>
      formatDateInZone(at, timeZone, {
        variant:
          Math.abs(Date.parse(at) - Date.now()) < SAME_YEAR_DAYS * DAY_MS
            ? "day-month"
            : "date",
      });
    const time = (at: string) => isoToWall(at, timeZone).time;
    const weekday = new Intl.DateTimeFormat(language, {
      weekday: "short",
      timeZone,
    });
    const nearby = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
    return {
      day,
      time,
      moment: (at: string) => `${day(at)}, ${time(at)}`,
      weekdayAndDay: (at: string) =>
        `${weekday.format(new Date(at))} ${day(at)}`,
      /** "tomorrow", for a day next to today; null for any other. */
      nearDay: (at: string) => {
        const today = isoDate(new Date().toISOString(), timeZone);
        const away = Math.round(
          (Date.parse(isoDate(at, timeZone)) - Date.parse(today)) / DAY_MS,
        );
        return Math.abs(away) <= 1 ? nearby.format(away, "day") : null;
      },
      /** 0 for Sunday. */
      weekdayNumber: (at: string) =>
        new Date(isoDate(at, timeZone)).getUTCDay(),
    };
  }, [language, timeZone]);
}
