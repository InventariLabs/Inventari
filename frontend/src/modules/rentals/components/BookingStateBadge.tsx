import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { Badge } from "@/module-sdk";

import type { BookingStatus } from "../api/rentals";

const STATUS_KEYS: Record<BookingStatus, string> = {
  RESERVED: "status.reserved",
  PICKED_UP: "status.picked_up",
  RETURNED: "status.returned",
  CANCELLED: "status.cancelled",
};

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/**
 * How long a loan is late: minutes under an hour, hours and minutes under a day, then
 * days and hours. The server's reminder mail uses the same rule.
 */
function lateDuration(minutes: number, t: TFunction): string {
  if (minutes < MINUTES_PER_HOUR) {
    return t("status.lateMinutes", { count: minutes });
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const restMinutes = minutes % MINUTES_PER_HOUR;
  if (minutes < MINUTES_PER_DAY) {
    const hourPart = t("status.lateHours", { count: hours });
    return restMinutes
      ? `${hourPart} ${t("status.lateMinutes", { count: restMinutes })}`
      : hourPart;
  }
  const days = Math.floor(minutes / MINUTES_PER_DAY);
  const restHours = Math.floor((minutes % MINUTES_PER_DAY) / MINUTES_PER_HOUR);
  const dayPart = t("status.lateDays", { count: days });
  return restHours
    ? `${dayPart} ${t("status.lateHours", { count: restHours })}`
    : dayPart;
}

/** "2 days 6 hours late". */
export function lateText(minutes: number, t: TFunction): string {
  return t("status.lateFor", { duration: lateDuration(minutes, t) });
}

/** A booking's state, late winning over the stored status (it is derived). */
export function BookingStateBadge({
  status,
  isLate,
  lateMinutes,
}: {
  status: BookingStatus;
  isLate?: boolean;
  lateMinutes?: number;
}) {
  const { t } = useTranslation("rentals");
  if (isLate) {
    return (
      <Badge variant="danger">
        {lateMinutes && lateMinutes > 0
          ? lateText(lateMinutes, t)
          : t("status.late")}
      </Badge>
    );
  }
  const variant =
    status === "RESERVED"
      ? "info"
      : status === "PICKED_UP"
        ? "success"
        : status === "RETURNED"
          ? "secondary"
          : "outline";
  return <Badge variant={variant}>{t(STATUS_KEYS[status])}</Badge>;
}
