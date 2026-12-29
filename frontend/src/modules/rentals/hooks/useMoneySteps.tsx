import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button, useHasRole } from "@/module-sdk";

import { rentalsApi, type Booking } from "../api/rentals";
import {
  CancelLateFeeSheet,
  ReturnDepositSheet,
} from "../components/ChargeSheets";
import { depositText } from "../lib/deposit";
import { useMoney } from "../lib/money";
import { holdsDeposit } from "../lib/settled";
import { useBookingDates } from "./useBookingDates";
import { useBookingWrite } from "./useRentals";

export interface MoneyStep {
  done: boolean;
  title: string;
  note?: ReactNode;
  /** What can be recorded now, if anything. */
  action: { label: string; isLoading?: boolean; onClick: () => void } | null;
  /** A quieter button beside it. */
  aside?: ReactNode;
}

/**
 * The booking's payment and deposit as steps of its checklist. Their marks follow what
 * was recorded; nothing here charges anyone.
 */
export function useMoneySteps(booking: Booking, canWrite: boolean) {
  const [sheet, setSheet] = useState<"deposit" | "fee" | null>(null);
  const close = () => setSheet(null);
  const payment = usePaymentStep(booking, canWrite, () => setSheet("fee"));
  const deposit = useDepositStep(booking, canWrite, () => setSheet("deposit"));
  const held = booking.charges?.deposit?.held;
  const fee = booking.charges?.late_fee;
  const dialogs = (
    <>
      {sheet === "deposit" && held != null ? (
        <ReturnDepositSheet booking={booking} held={held} onClose={close} />
      ) : null}
      {sheet === "fee" && fee ? (
        <CancelLateFeeSheet
          booking={booking}
          amount={fee.amount}
          onClose={close}
        />
      ) : null}
    </>
  );
  return { payment, deposit, dialogs };
}

function usePaymentStep(
  booking: Booking,
  canWrite: boolean,
  onCancelFee: () => void,
): MoneyStep | null {
  const { t } = useTranslation("rentals");
  const format = useMoney();
  const { day } = useBookingDates();
  const isAdmin = useHasRole(["admin"]);
  const mark = useBookingWrite((paid: boolean) =>
    rentalsApi.setPaid(booking.id, paid),
  );
  const { charges } = booking;
  // A cancelled booking has a payment to see to only where one was recorded.
  if (!charges || (booking.status === "CANCELLED" && !charges.paid_at)) {
    return null;
  }
  const money = (amount: string) => format(amount, charges.currency);
  const fee = charges.late_fee?.cancelled_at ? null : charges.late_fee;
  let note: string | null = null;
  if (charges.paid_at) {
    note = [t("charges.paid"), day(charges.paid_at), charges.paid_by_name]
      .filter(Boolean)
      .join(" · ");
  } else if (fee) {
    note = t("checklist.rentalAndFee", {
      count: fee.days,
      rental: money(charges.total),
      fee: money(fee.amount),
    });
  } else if (booking.status === "RESERVED" && !charges.paid) {
    note = t("checklist.payLater");
  }
  // Nothing due counts as paid, with no mark anybody set to take back.
  const canMark = canWrite && (!charges.paid || Boolean(charges.paid_at));
  return {
    done: charges.paid,
    title: t("checklist.payment", { amount: money(charges.due) }),
    note,
    action: canMark
      ? {
          label: charges.paid ? t("charges.unmarkPaid") : t("charges.markPaid"),
          isLoading: mark.isPending,
          onClick: () => mark.mutate(!charges.paid),
        }
      : null,
    aside:
      fee && canWrite && isAdmin ? (
        <Button type="button" variant="ghost" onClick={onCancelFee}>
          {t("late.cancel")}
        </Button>
      ) : null,
  };
}

function useDepositStep(
  booking: Booking,
  canWrite: boolean,
  onReturn: () => void,
): MoneyStep | null {
  const { t } = useTranslation("rentals");
  const format = useMoney();
  const { day } = useBookingDates();
  const take = useBookingWrite(() => rentalsApi.takeDeposit(booking.id));
  const deposit = booking.charges?.deposit;
  if (!deposit) return null;
  const money = (amount: string | number) =>
    format(amount, booking.charges?.currency);
  if (deposit.held == null) {
    // A cancelled booking takes no deposit, and one already taken still goes back.
    if (booking.status === "CANCELLED") return null;
    return {
      done: false,
      title: t("checklist.deposit", { amount: money(deposit.expected) }),
      note:
        deposit.percent == null
          ? null
          : t("charges.percentOfPrice", { percent: Number(deposit.percent) }),
      action: canWrite
        ? {
            label: t("charges.takeDeposit"),
            isLoading: take.isPending,
            onClick: () => take.mutate(undefined),
          }
        : null,
    };
  }
  const held = holdsDeposit(booking);
  // Before the hand-out the step is taking it; from then on, giving it back.
  const givingBack = held && booking.status !== "RESERVED";
  const amount = money(deposit.held);
  return {
    done: !givingBack,
    title: givingBack
      ? t("checklist.returnDeposit", { amount })
      : t("checklist.deposit", { amount }),
    note: givingBack
      ? t("checklist.wholeOrPart")
      : depositText(t, deposit, money, day),
    action:
      canWrite && held
        ? { label: t("charges.returnDeposit"), onClick: onReturn }
        : null,
  };
}
