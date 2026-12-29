import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Badge, Button, cn } from "@/module-sdk";

import type { Booking, Charges } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import { usePaperPrint } from "../hooks/usePaperPrint";
import { depositText } from "../lib/deposit";
import { lateFeeText } from "../lib/lateFee";
import { useMoney } from "../lib/money";
import { holdsDeposit } from "../lib/settled";
import { PriceChangeSheet } from "./ChargeSheets";

type FormatMoney = (value: string | number) => string;
type Day = ReturnType<typeof useBookingDates>["day"];

function LateFeeLine({
  late,
  money,
  day,
}: {
  late: Charges["late_fee"];
  money: FormatMoney;
  day: Day;
}) {
  const { t } = useTranslation("rentals");
  if (!late) return null;
  return (
    <BillLine
      testId="booking-late-fee"
      danger={!late.cancelled_at}
      name={t("late.title")}
      note={
        late.cancelled_at
          ? t("late.cancelled", {
              amount: money(late.amount),
              reason: late.cancel_reason ?? "",
              who: late.cancelled_by_name ?? "",
              date: day(late.cancelled_at),
            })
          : lateFeeText(t, late, money)
      }
      amount={
        late.cancelled_at ? (
          <s className="text-on-muted">{money(late.amount)}</s>
        ) : (
          money(late.amount)
        )
      }
    />
  );
}

function DepositLine({
  booking,
  charges,
  money,
  day,
}: {
  booking: Booking;
  charges: Charges;
  money: FormatMoney;
  day: Day;
}) {
  const { t } = useTranslation("rentals");
  const { deposit } = charges;
  if (!deposit) return null;
  if (deposit.held == null && booking.status === "CANCELLED") return null;
  return (
    <div className="rounded-lg border border-dashed border-gray-400 px-3 py-2">
      <BillLine
        name={
          holdsDeposit(booking) ? t("charges.depositHeld") : t("price.deposit")
        }
        note={depositText(t, deposit, money, day)}
        amount={money(deposit.held ?? deposit.expected)}
      />
    </div>
  );
}

/** What the booking costs: every amount and what it comes from. */
export function BookingBill({
  booking,
  charges,
  canWrite,
}: {
  booking: Booking;
  charges: Charges;
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const format = useMoney();
  const { day } = useBookingDates();
  const [changingPrice, setChangingPrice] = useState(false);
  const { print, printing, printFailed } = usePaperPrint(booking.id, charges);
  const money = (value: string | number) => format(value, charges.currency);
  const days = t("counted.days", { count: charges.days });
  const cancelled = booking.status === "CANCELLED";
  const byHand = charges.manual_total != null;
  const change = Number(charges.total) - Number(charges.computed_total);
  const { late_fee: late } = charges;
  return (
    <section
      data-testid="booking-charges"
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface-card p-4 md:px-5"
    >
      <h2 className="m-0 text-base font-semibold">{t("charges.title")}</h2>
      <BillLine
        name={t("price.rental")}
        note={
          byHand
            ? t("charges.byPriceList", { days })
            : `${day(booking.starts_at)} – ${day(booking.ends_at)}, ${days}`
        }
        amount={money(charges.computed_total)}
      />
      {byHand && change !== 0 ? (
        <BillLine
          name={change < 0 ? t("charges.discount") : t("charges.surcharge")}
          note={charges.manual_reason}
          amount={`${change < 0 ? "−" : "+"}${money(Math.abs(change))}`}
        />
      ) : null}
      <LateFeeLine late={late} money={money} day={day} />
      <div aria-hidden="true" className="h-0.5 bg-current" />
      <div className="flex items-center justify-between gap-3">
        <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
          {t("charges.due")}
          {/* A cancelled booking waits for no payment. */}
          {charges.paid || !cancelled ? (
            <Badge variant={charges.paid ? "success" : "warning"}>
              {charges.paid ? t("charges.paid") : t("charges.unpaid")}
            </Badge>
          ) : null}
        </span>
        <span className="whitespace-nowrap text-xl font-semibold tabular-nums">
          {money(charges.due)}
        </span>
      </div>
      <DepositLine
        booking={booking}
        charges={charges}
        money={money}
        day={day}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {canWrite && !cancelled ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => setChangingPrice(true)}
          >
            {t("price.change")}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          isLoading={printing === "quote"}
          onClick={() => void print("quote")}
        >
          {t("papers.quote", { number: charges.quote_number })}
        </Button>
      </div>
      {printFailed ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {t("detail.printFailed")}
        </p>
      ) : null}
      {changingPrice ? (
        <PriceChangeSheet
          booking={booking}
          charges={charges}
          onClose={() => setChangingPrice(false)}
        />
      ) : null}
    </section>
  );
}

function BillLine({
  name,
  note,
  amount,
  danger = false,
  testId,
}: {
  name: string;
  note?: ReactNode;
  amount: ReactNode;
  danger?: boolean;
  testId?: string;
}) {
  const color = danger ? "text-on-danger" : "";
  return (
    <div data-testid={testId} className="flex justify-between gap-3 text-sm">
      <div className="min-w-0">
        <div className={color}>{name}</div>
        {note ? (
          <div className="text-xs text-on-muted tabular-nums [overflow-wrap:anywhere]">
            {note}
          </div>
        ) : null}
      </div>
      <span className={cn("whitespace-nowrap tabular-nums", color)}>
        {amount}
      </span>
    </div>
  );
}
