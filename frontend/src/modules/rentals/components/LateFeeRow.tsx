import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  LineRow,
  formatDateInZone,
  useHasRole,
  useOrganizationTimezone,
  useRecordOnPhone,
} from "@/module-sdk";

import type { Booking } from "../api/rentals";
import { lateBreakdown } from "../lib/lateFee";
import { useMoney } from "../lib/money";
import { CancelLateFeeSheet } from "./ChargeSheets";
import { ACTION_COLUMN } from "./actionColumn";

/**
 * The late fee, shown before a return is confirmed and on the charges after it.
 * Only an administrator of the organization is offered to cancel it.
 */
export function LateFeeRow({
  booking,
  canWrite,
  className = "",
}: {
  booking: Booking;
  canWrite: boolean;
  className?: string;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  const timezone = useOrganizationTimezone();
  const onPhone = useRecordOnPhone();
  const isAdmin = useHasRole(["admin"]);
  const [cancelling, setCancelling] = useState(false);
  const charges = booking.charges;
  const late = charges?.late_fee;
  if (!late) return null;
  const amount = money(late.amount, charges.currency);
  const detail = late.cancelled_at
    ? t("late.cancelled", {
        amount,
        reason: late.cancel_reason ?? "",
        who: late.cancelled_by_name ?? "",
        date: formatDateInZone(late.cancelled_at, timezone),
      })
    : lateBreakdown(t, late, (value) => money(value, charges.currency));
  const cancel =
    canWrite && isAdmin && !late.cancelled_at ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setCancelling(true)}
      >
        {t("late.cancel")}
      </Button>
    ) : null;
  const shownAmount = late.cancelled_at ? (
    <s className="text-on-muted">{amount}</s>
  ) : (
    amount
  );
  return (
    <>
      {onPhone ? (
        <LineRow
          testId="booking-late-fee"
          name={t("late.title")}
          detail={
            late.cancelled_at
              ? detail
              : t("late.startedDays", { count: late.days })
          }
          amount={shownAmount}
        >
          {late.cancelled_at ? null : (
            <>
              <p className="m-0 text-xs text-on-muted">{detail}</p>
              {cancel}
            </>
          )}
        </LineRow>
      ) : (
        <div
          data-testid="booking-late-fee"
          className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 ${className}`}
        >
          <div className="min-w-0 flex-1 basis-56">
            <div className="text-sm font-medium">{t("late.title")}</div>
            <div className="text-xs text-on-muted [overflow-wrap:anywhere]">
              {detail}
            </div>
          </div>
          <span className="whitespace-nowrap text-sm font-semibold tabular-nums">
            {shownAmount}
          </span>
          <div className={ACTION_COLUMN}>{cancel}</div>
        </div>
      )}
      {cancelling ? (
        <CancelLateFeeSheet
          booking={booking}
          amount={late.amount}
          onClose={() => setCancelling(false)}
        />
      ) : null}
    </>
  );
}
