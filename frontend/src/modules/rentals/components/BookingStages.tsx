import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";

import { cn } from "@/module-sdk";

import type { Booking } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import { isSettled } from "../lib/settled";

interface Stage {
  key: string;
  label: string;
  note: string;
}

/** How many stages are behind the booking; the next one is where it stands. */
function stagesDone(booking: Booking, count: number): number {
  if (booking.status === "PICKED_UP") return 2;
  if (booking.status === "RETURNED") return isSettled(booking) ? count : 3;
  return 1;
}

function stageLineColor(isDone: boolean, isCurrent: boolean) {
  return isDone || isCurrent ? "bg-primary-700" : "bg-border";
}

function stageStepClass(stacked: boolean) {
  return cn(
    "flex items-center gap-2.5",
    stacked && "relative min-w-0 flex-1 flex-col gap-1.5 text-center",
  );
}

function stageMarkerClass(isDone: boolean, isCurrent: boolean, late: boolean) {
  return cn(
    "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
    isDone && "bg-primary-700 text-primary-foreground",
    isCurrent && "bg-surface-card outline outline-4 ring-2 ring-inset",
    isCurrent &&
      (late
        ? "text-on-danger outline-red-100 ring-current"
        : "text-on-primary outline-primary-100 ring-primary-700"),
    !isDone &&
      !isCurrent &&
      "bg-surface-card text-on-muted ring-2 ring-inset ring-border",
  );
}

function stageLabelClass(stacked: boolean, isCurrent: boolean, late: boolean) {
  return cn(
    "block text-sm font-semibold [overflow-wrap:anywhere]",
    // Four long names side by side on the narrowest phone.
    stacked && "max-[359px]:text-xs",
    isCurrent && (late ? "text-on-danger" : "text-on-primary"),
  );
}

function StageItem({
  stage,
  index,
  done,
  cancelled,
  stacked,
  isLate,
}: {
  stage: Stage;
  index: number;
  done: number;
  cancelled: boolean;
  stacked: boolean;
  isLate: boolean;
}) {
  const isDone = index < done;
  const isCurrent = index === done && !cancelled;
  const late = isCurrent && isLate;
  return (
    <Fragment>
      {index > 0 && !stacked ? (
        <li
          aria-hidden="true"
          className={cn(
            "mx-3 h-0.5 w-6 shrink-0 2xl:mx-5 2xl:w-10",
            stageLineColor(isDone, isCurrent),
          )}
        />
      ) : null}
      <li
        aria-current={isCurrent ? "step" : undefined}
        className={stageStepClass(stacked)}
      >
        {index > 0 && stacked ? (
          <span
            aria-hidden="true"
            className={cn(
              "absolute -left-1/2 top-4 mx-6 h-0.5 w-[calc(100%-3rem)]",
              stageLineColor(isDone, isCurrent),
            )}
          />
        ) : null}
        <span
          aria-hidden="true"
          className={stageMarkerClass(isDone, isCurrent, late)}
        >
          {isDone ? <Check size={16} /> : index + 1}
        </span>
        <span className="min-w-0 max-w-full">
          <span className={stageLabelClass(stacked, isCurrent, late)}>
            {stage.label}
          </span>
          {cancelled && index > 0 ? null : (
            <span className="block text-xs text-on-muted">{stage.note}</span>
          )}
        </span>
      </li>
    </Fragment>
  );
}

/** Where the booking stands. Without prices there is nothing to settle. */
export function BookingStages({
  booking,
  stacked = false,
}: {
  booking: Booking;
  /** A phone writes each name under its mark. */
  stacked?: boolean;
}) {
  const { t } = useTranslation("rentals");
  const dates = useBookingDates();
  const cancelled = booking.status === "CANCELLED";
  const near = dates.nearDay(booking.starts_at);
  const pickup = near
    ? `${near}, ${dates.time(booking.starts_at)}`
    : dates.day(booking.starts_at);
  const due = dates.day(booking.ends_at);
  const stages: Stage[] = [
    {
      key: "reservation",
      label: t("stages.reservation"),
      note: dates.day(booking.created_at),
    },
    {
      key: "pickup",
      label: t("stages.pickup"),
      note: booking.handed_out_at ? dates.day(booking.handed_out_at) : pickup,
    },
    {
      key: "return",
      label: t("form.return"),
      note: booking.returned_at
        ? dates.day(booking.returned_at)
        : booking.is_late
          ? t("stages.wasDue", { date: due })
          : due,
    },
  ];
  if (booking.charges) {
    stages.push({
      key: "settlement",
      label: t("stages.settlement"),
      note:
        booking.status !== "RETURNED"
          ? t("stages.afterReturn")
          : isSettled(booking)
            ? t("stages.settled")
            : t("stages.toSettle"),
    });
  }
  const done = stagesDone(booking, stages.length);
  return (
    <ol
      aria-label={t("stages.label")}
      className={cn("m-0 flex list-none p-0", !stacked && "items-center")}
    >
      {stages.map((stage, index) => (
        <StageItem
          key={stage.key}
          stage={stage}
          index={index}
          done={done}
          cancelled={cancelled}
          stacked={stacked}
          isLate={booking.is_late}
        />
      ))}
    </ol>
  );
}
