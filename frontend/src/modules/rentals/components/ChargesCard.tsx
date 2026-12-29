import { useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import {
  formatQuantityLocale,
  Badge,
  Button,
  LineRow,
  RecordFrame,
  Table,
  Th,
  formatDateInZone,
  useOrganizationTimezone,
  useRecordOnPhone,
} from "@/module-sdk";

import { rentalsApi, type Booking, type Charges } from "../api/rentals";
import { useBookingWrite } from "../hooks/useRentals";
import { countedText, useMoney } from "../lib/money";
import { PriceChangeSheet, ReturnDepositSheet } from "./ChargeSheets";
import { LateFeeRow } from "./LateFeeRow";
import { ACTION_COLUMN } from "./actionColumn";

/**
 * What the booking costs and what was recorded about it by hand. Nothing here
 * charges anyone.
 */
export function ChargesCard({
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
  const timezone = useOrganizationTimezone();
  const onPhone = useRecordOnPhone();
  const [sheet, setSheet] = useState<"price" | "deposit" | null>(null);
  const money = (value: string | number) => format(value, charges.currency);
  const day = (at: string) => formatDateInZone(at, timezone);
  const open = canWrite && booking.status !== "CANCELLED";
  // While the return is being taken, the fee stands there, beside its button.
  const lateFee =
    booking.status === "PICKED_UP" && canWrite ? null : (
      <LateFeeRow booking={booking} canWrite={canWrite} />
    );
  const deposit = charges.deposit;

  const rentalDetail =
    charges.manual_total != null
      ? t("charges.changedFrom", {
          amount: money(charges.computed_total),
          reason: charges.manual_reason ?? "",
        })
      : `${day(booking.starts_at)} – ${day(booking.ends_at)}, ${t(
          "counted.days",
          { count: charges.days },
        )}`;
  const changePrice = open ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => setSheet("price")}
    >
      {t("price.change")}
    </Button>
  ) : null;

  const paidDetail = (
    <PaidDetail
      charges={charges}
      on={charges.paid_at ? day(charges.paid_at) : null}
    />
  );
  const paidButton = hasPaidAction(booking, charges, canWrite) ? (
    <PaidButton booking={booking} paid={charges.paid} />
  ) : null;
  const depositDetail = deposit ? depositText(t, deposit, money, day) : "";
  const depositButton = deposit ? (
    <DepositButton
      booking={booking}
      deposit={deposit}
      canWrite={canWrite}
      onReturn={() => setSheet("deposit")}
    />
  ) : null;
  const depositAmount = deposit ? money(deposit.held ?? deposit.expected) : "";

  const sheets = (
    <>
      {sheet === "price" ? (
        <PriceChangeSheet
          booking={booking}
          charges={charges}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === "deposit" && deposit?.held != null ? (
        <ReturnDepositSheet
          booking={booking}
          held={deposit.held}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );

  const lineName = (line: Charges["lines"][number]) =>
    line.quantity > 1
      ? `${line.name} × ${formatQuantityLocale(line.quantity)}`
      : line.name;

  if (onPhone) {
    return (
      <RecordFrame title={t("charges.title")} data-testid="booking-charges">
        <LineRow
          name={t("price.rental")}
          detail={rentalDetail}
          amount={money(charges.total)}
        >
          {charges.lines.map((line) => (
            <div
              key={line.line_id}
              className="flex justify-between gap-3 text-xs text-on-muted"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {lineName(line)} · {countedText(t, line.counted)}
              </span>
              <span className="whitespace-nowrap tabular-nums">
                {line.amount == null ? "–" : money(line.amount)}
              </span>
            </div>
          ))}
          {changePrice}
        </LineRow>
        {lateFee}
        {deposit ? (
          <LineRow
            name={t("price.deposit")}
            detail={depositDetail}
            amount={depositAmount}
          />
        ) : null}
        <LineRow
          name={t("charges.due")}
          detail={paidDetail}
          amount={money(charges.due)}
        />
        <div className="flex gap-2 py-3 empty:hidden [&>button]:flex-1">
          {depositButton}
          {paidButton}
        </div>
        {sheets}
      </RecordFrame>
    );
  }

  return (
    <section
      data-testid="booking-charges"
      className="overflow-hidden rounded-xl border border-border bg-surface-card"
    >
      <h2 className="m-0 border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
        {t("charges.title")}
      </h2>
      <Table caption={t("charges.title")}>
        <thead>
          <tr>
            <Th>{t("charges.columns.equipment")}</Th>
            <Th>{t("charges.columns.counted")}</Th>
            <Th className="text-right">{t("charges.columns.amount")}</Th>
          </tr>
        </thead>
        <tbody>
          {charges.lines.map((line) => (
            <tr key={line.line_id} className="border-t border-border">
              <td className="px-4 py-2.5 text-sm [overflow-wrap:anywhere]">
                {lineName(line)}
              </td>
              <td className="px-4 py-2.5 text-sm text-on-muted">
                {countedText(t, line.counted)}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right text-sm tabular-nums">
                {line.amount == null ? "–" : money(line.amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="divide-y divide-border border-t border-border">
        <ChargeRow
          title={t("price.rental")}
          detail={rentalDetail}
          amount={money(charges.total)}
          action={changePrice}
        />
        {lateFee}
        <ChargeRow
          title={t("charges.due")}
          detail={paidDetail}
          amount={money(charges.due)}
          action={paidButton}
          strong
        />
        {deposit ? (
          <ChargeRow
            title={t("price.deposit")}
            detail={depositDetail}
            amount={depositAmount}
            action={depositButton}
          />
        ) : null}
      </div>
      {sheets}
    </section>
  );
}

type Deposit = NonNullable<Charges["deposit"]>;

/** Where the deposit stands: still to take, held, or given back. */
function depositText(
  t: TFunction<"rentals">,
  deposit: Deposit,
  money: (value: string | number) => string,
  day: (at: string) => string,
): string {
  if (deposit.held == null) {
    return deposit.percent == null
      ? t("charges.notTaken")
      : t("charges.percentNotTaken", { percent: Number(deposit.percent) });
  }
  if (deposit.returned_at == null) {
    const taken = deposit.taken_at ? day(deposit.taken_at) : "";
    return [t("charges.takenOn", { date: taken }), deposit.taken_by_name]
      .filter(Boolean)
      .join(" · ");
  }
  const kept = deposit.kept_reason
    ? t("charges.kept", {
        amount: money(Number(deposit.held) - Number(deposit.returned)),
        reason: deposit.kept_reason,
      })
    : null;
  return [
    t("charges.returnedOn", {
      amount: money(deposit.returned ?? "0"),
      date: day(deposit.returned_at),
    }),
    deposit.returned_by_name,
    kept,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The deposit's one next step, for whoever may record it. */
function DepositButton({
  booking,
  deposit,
  canWrite,
  onReturn,
}: {
  booking: Booking;
  deposit: Deposit;
  canWrite: boolean;
  onReturn: () => void;
}) {
  const { t } = useTranslation("rentals");
  const onPhone = useRecordOnPhone();
  const take = useBookingWrite(() => rentalsApi.takeDeposit(booking.id));
  const toTake = deposit.held == null;
  // A cancelled booking takes no deposit, and one already taken still goes back.
  const offered = toTake
    ? booking.status !== "CANCELLED"
    : deposit.returned_at == null;
  if (!canWrite || !offered) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size={onPhone ? undefined : "sm"}
      isLoading={take.isPending}
      onClick={() => (toTake ? take.mutate(undefined) : onReturn())}
    >
      {toTake ? t("charges.takeDeposit") : t("charges.returnDeposit")}
    </Button>
  );
}

function PaidDetail({ charges, on }: { charges: Charges; on: string | null }) {
  const { t } = useTranslation("rentals");
  const withLateFee = charges.late_fee && !charges.late_fee.cancelled_at;
  const note = [
    charges.paid && on
      ? [on, charges.paid_by_name].filter(Boolean).join(" · ")
      : null,
    withLateFee ? t("charges.withLateFee") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge variant={charges.paid ? "success" : "warning"}>
        {charges.paid ? t("charges.paid") : t("charges.unpaid")}
      </Badge>
      {note}
    </span>
  );
}

/**
 * Nothing due counts as paid, with no mark anybody set to take back; a cancelled
 * booking is not marked paid.
 */
function hasPaidAction(booking: Booking, charges: Charges, canWrite: boolean) {
  if (!canWrite) return false;
  return charges.paid
    ? Boolean(charges.paid_at)
    : booking.status !== "CANCELLED";
}

function PaidButton({ booking, paid }: { booking: Booking; paid: boolean }) {
  const { t } = useTranslation("rentals");
  const onPhone = useRecordOnPhone();
  const mark = useBookingWrite((value: boolean) =>
    rentalsApi.setPaid(booking.id, value),
  );
  const markLabel = onPhone
    ? t("charges.markPaidShort")
    : t("charges.markPaid");
  return (
    <Button
      type="button"
      variant="outline"
      size={onPhone ? undefined : "sm"}
      isLoading={mark.isPending}
      onClick={() => mark.mutate(!paid)}
    >
      {paid ? t("charges.unmarkPaid") : markLabel}
    </Button>
  );
}

function ChargeRow({
  title,
  detail,
  amount,
  action,
  strong,
}: {
  title: string;
  detail: ReactNode;
  amount: string;
  action: ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className={`text-sm ${strong ? "font-semibold" : "font-medium"}`}>
          {title}
        </div>
        <div className="text-xs text-on-muted [overflow-wrap:anywhere]">
          {detail}
        </div>
      </div>
      <span
        className={`whitespace-nowrap tabular-nums ${
          strong ? "text-base font-semibold" : "text-sm font-semibold"
        }`}
      >
        {amount}
      </span>
      <div className={ACTION_COLUMN}>{action}</div>
    </div>
  );
}
