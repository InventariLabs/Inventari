import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Printer } from "lucide-react";

import { Button, useRecordOnPhone } from "@/module-sdk";

import type { Booking } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import type { useMoneySteps } from "../hooks/useMoneySteps";
import { isSettled } from "../lib/settled";
import { lateText } from "./BookingStateBadge";
import { BookingAgreement } from "./BookingAgreement";
import { CheckRow, ChecklistCard, ChecklistFooter } from "./ChecklistCard";
import { MoneyRow } from "./MoneyRow";
import { ReturnForm } from "./ReturnForm";
import { ReturnedUnits } from "./ReturnedUnits";

interface ChecklistProps {
  booking: Booking;
  canWrite: boolean;
  money: ReturnType<typeof useMoneySteps>;
  onExtend: () => void;
  onReturned: () => void;
  pickList: { print: () => void; printing: boolean };
}

/** What the booking's current stage takes, and its one main step. */
export function BookingChecklist(props: ChecklistProps) {
  const { booking, canWrite, money, onExtend, onReturned } = props;
  if (booking.status === "RESERVED") return <HandOutChecklist {...props} />;
  if (booking.status === "PICKED_UP" && canWrite) {
    return (
      <ReturnForm booking={booking} onDone={onReturned} onExtend={onExtend}>
        <MoneyRow testId="booking-payment" step={money.payment} />
        <MoneyRow testId="booking-deposit" step={money.deposit} />
      </ReturnForm>
    );
  }
  return <SettleChecklist booking={booking} money={money} />;
}

function HandOutChecklist({
  booking,
  canWrite,
  money,
  onExtend,
  pickList,
}: ChecklistProps) {
  const { t } = useTranslation("rentals");
  const navigate = useNavigate();
  const onPhone = useRecordOnPhone();
  const title = useHandOutTitle(booking, onPhone);
  const pickup = `/rentals/bookings/${booking.id}/pickup`;
  // Once its window has ended a reservation is extended before it can go out.
  const passed = !booking.can_pickup;
  return (
    <ChecklistCard
      title={title}
      aside={
        <Button
          type="button"
          variant="outline"
          className="max-md:hidden"
          leftIcon={<Printer size={16} />}
          isLoading={pickList.printing}
          onClick={pickList.print}
        >
          {t("detail.printPickList")}
        </Button>
      }
    >
      {passed ? (
        <p className="m-0 bg-amber-50 px-4 py-3 text-sm text-on-warning md:px-5">
          {canWrite
            ? t("detail.windowPassed")
            : t("detail.windowPassedReadOnly")}
        </p>
      ) : null}
      {booking.charges ? (
        <BookingAgreement
          booking={booking}
          charges={booking.charges}
          canWrite={canWrite}
        />
      ) : null}
      <MoneyRow testId="booking-payment" step={money.payment} />
      <MoneyRow testId="booking-deposit" step={money.deposit} />
      {canWrite && booking.can_pickup ? (
        <ChecklistFooter
          next={{
            label: t("detail.handOut"),
            to: pickup,
            onClick: () => navigate(pickup),
          }}
          second={{
            label: t("detail.printPickListShort"),
            isLoading: pickList.printing,
            onClick: pickList.print,
          }}
        />
      ) : null}
      {canWrite && passed && booking.can_extend ? (
        <ChecklistFooter
          next={{ label: t("detail.extend"), onClick: onExtend }}
        />
      ) : null}
    </ChecklistCard>
  );
}

/** "Hand-out tomorrow, on Wednesday at 09:00"; a phone leaves the weekday out. */
function useHandOutTitle(booking: Booking, onPhone: boolean): string {
  const { t } = useTranslation("rentals");
  const { day, time, nearDay, weekdayNumber } = useBookingDates();
  const at = booking.starts_at;
  if (!booking.can_pickup) return t("stages.pickup");
  const near = nearDay(at);
  if (onPhone) {
    return t("checklist.handOutShort", {
      day: near ?? day(at),
      time: time(at),
    });
  }
  const onWeekday = [
    t("checklist.onWeekday.sunday"),
    t("checklist.onWeekday.monday"),
    t("checklist.onWeekday.tuesday"),
    t("checklist.onWeekday.wednesday"),
    t("checklist.onWeekday.thursday"),
    t("checklist.onWeekday.friday"),
    t("checklist.onWeekday.saturday"),
  ];
  const weekday = onWeekday[weekdayNumber(at)];
  return near
    ? t("checklist.handOutNear", { day: near, weekday, time: time(at) })
    : t("checklist.handOutOn", { weekday, date: day(at), time: time(at) });
}

function settleTitle(booking: Booking, t: TFunction<"rentals">) {
  if (booking.status === "CANCELLED") return t("status.cancelled");
  if (booking.status === "PICKED_UP") return t("form.return");
  if (!booking.charges) return t("status.returned");
  return isSettled(booking) ? t("checklist.settled") : t("stages.settlement");
}

type PaymentStep = NonNullable<ChecklistProps["money"]["payment"]>;
type DepositStep = NonNullable<ChecklistProps["money"]["deposit"]>;

/** The first thing still open is the card's button, and leaves its own row. */
function settleLead(
  due: boolean,
  payment: PaymentStep | null,
  deposit: DepositStep | null,
): "payment" | "deposit" | null {
  if (!due) return null;
  if (payment && !payment.done) return "payment";
  if (deposit && !deposit.done) return "deposit";
  return null;
}

function settleTone(
  booking: Booking,
  due: boolean,
  isBack: boolean,
  cancelled: boolean,
): "late" | "due" | "quiet" {
  if (booking.is_late) return "late";
  return due || !(isBack || cancelled) ? "due" : "quiet";
}

/** After the return, and for a reader who only looks on. */
function SettleChecklist({
  booking,
  money,
}: Pick<ChecklistProps, "booking" | "money">) {
  const { t } = useTranslation("rentals");
  const { payment, deposit } = money;
  const units = booking.lines.flatMap((line) => line.units ?? []);
  const back = units.filter((unit) => unit.is_out === false);
  const isBack = booking.status === "RETURNED";
  const cancelled = booking.status === "CANCELLED";
  const due = isBack && !isSettled(booking);
  const steps = { payment, deposit };
  const lead = settleLead(due, payment, deposit);
  const next = lead && steps[lead]?.action;
  return (
    <ChecklistCard
      title={settleTitle(booking, t)}
      tone={settleTone(booking, due, isBack, cancelled)}
      aside={
        booking.is_late && booking.late_minutes ? (
          <span className="text-sm text-on-danger max-md:hidden">
            {lateText(booking.late_minutes, t)}
          </span>
        ) : null
      }
    >
      {cancelled ? (
        <p className="m-0 px-4 py-4 text-sm text-on-muted md:px-5">
          {t("checklist.cancelledNote")}
        </p>
      ) : (
        <CheckRow
          testId="booking-equipment"
          done={isBack}
          title={
            isBack ? t("checklist.equipmentBack") : t("checklist.equipmentOut")
          }
          note={
            !isBack && back.length
              ? `${t("detail.partlyReturned")}: ${t("detail.returnedOf", {
                  returned: booking.returned_count,
                  total: booking.returned_count + booking.outstanding_count,
                })}`
              : undefined
          }
        >
          <ReturnedUnits units={back} />
        </CheckRow>
      )}
      <MoneyRow
        testId="booking-payment"
        step={payment}
        leads={Boolean(next) && lead === "payment"}
      />
      <MoneyRow
        testId="booking-deposit"
        step={deposit}
        leads={Boolean(next) && lead === "deposit"}
      />
      {next ? <ChecklistFooter next={next} /> : null}
    </ChecklistCard>
  );
}
