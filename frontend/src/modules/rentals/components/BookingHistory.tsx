import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import type { Booking } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import { useUnitNames } from "../hooks/useUnitNames";
import { CONDITION_KEYS } from "../lib/condition";
import { useMoney } from "../lib/money";
import { moneyEventText } from "../lib/moneyHistory";

/** What was done about the booking, and by whom. */
export function BookingHistory({ booking }: { booking: Booking }) {
  const { t } = useTranslation("rentals");
  const names = useUnitNames();
  const money = useMoney();
  const { moment } = useBookingDates();
  const entries = historyRows(booking, t, moment, names, (amount) =>
    money(amount, booking.charges?.currency),
  );
  return (
    <section
      data-testid="booking-history"
      className="flex flex-col gap-2.5 rounded-xl border border-border bg-surface-card p-4 md:px-5"
    >
      <h2 className="m-0 text-base font-semibold">{t("detail.history")}</h2>
      {entries.map((entry) => (
        <div key={entry.key} className="[overflow-wrap:anywhere]">
          <div className="text-sm">{entry.label}</div>
          <div className="text-xs text-on-muted tabular-nums">
            {[moment(entry.at), entry.who].filter(Boolean).join(" · ")}
          </div>
          {entry.detail ? (
            <div className="text-xs text-on-secondary">{entry.detail}</div>
          ) : null}
        </div>
      ))}
    </section>
  );
}

type HistoryEntry = {
  key: string;
  at: string;
  label: string;
  who?: string | null;
  detail?: ReactNode;
};

/**
 * What happened to the booking, newest first: the reservation, the hand-out, every
 * partial return and extension, and the final return.
 *
 * Partial returns and extensions are read from the audit rows: a partial return leaves
 * the booking out, so no field holds it, and an extension overwrites the end it moved
 * from.
 */
function historyRows(
  booking: Booking,
  t: TFunction<"rentals">,
  moment: (at: string) => string,
  names: ReturnType<typeof useUnitNames>,
  amountOf: (amount: string) => string,
): HistoryEntry[] {
  const entries: HistoryEntry[] = [
    {
      key: "reserved",
      at: booking.created_at,
      label: t("detail.reserved"),
      who: booking.created_by_name,
    },
  ];
  if (booking.handed_out_at) {
    entries.push({
      key: "handed-out",
      at: booking.handed_out_at,
      label: t("detail.handedOut"),
    });
  }
  for (const [index, event] of (booking.partial_returns ?? []).entries()) {
    entries.push({
      key: `return-${index}`,
      at: event.at,
      label: t("detail.returnedPartly"),
      who: event.user_name,
      detail: (event.units ?? []).length ? (
        <span className="flex flex-col gap-0.5">
          {(event.units ?? []).map((unit, unitIndex) => (
            <span key={`${unit.item_name}-${unitIndex}`}>
              {unit.item_id
                ? names.label(unit.item_id, { name: unit.item_name })
                : unit.item_name}
              {unit.condition ? ` · ${t(CONDITION_KEYS[unit.condition])}` : ""}
              {unit.note ? ` · ${unit.note}` : ""}
            </span>
          ))}
        </span>
      ) : null,
    });
  }
  for (const [index, event] of (booking.extensions ?? []).entries()) {
    entries.push({
      key: `extension-${index}`,
      at: event.at,
      label: t("detail.extended", {
        date: moment(event.ends_at),
      }),
      who: event.user_name,
      detail: event.previous_ends_at
        ? t("detail.previousEnd", {
            date: moment(event.previous_ends_at),
          })
        : null,
    });
  }
  for (const [index, event] of (booking.money_events ?? []).entries()) {
    const { label, detail } = moneyEventText(t, event, amountOf);
    entries.push({
      key: `money-${index}`,
      at: event.at,
      label,
      who: event.user_name,
      detail,
    });
  }
  if (booking.returned_at) {
    entries.push({
      key: "returned",
      at: booking.returned_at,
      label: t("detail.returned"),
    });
  }
  return entries.sort(
    (left, right) => Date.parse(right.at) - Date.parse(left.at),
  );
}
