import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  DiscardDraftDialog,
  Input,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  moneyForInput,
  useDiscardGuard,
} from "@/module-sdk";

import { rentalsApi, type Booking, type Charges } from "../api/rentals";
import { useBookingWrite } from "../hooks/useRentals";
import { typedAmount, useMoney } from "../lib/money";

/** The rental's price set by hand, or taken back to the computed one. */
export function PriceChangeSheet({
  booking,
  charges,
  onClose,
}: {
  booking: Booking;
  charges: Charges;
  onClose: () => void;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  const initial = moneyForInput(charges.manual_total ?? charges.computed_total);
  const [total, setTotal] = useState(initial);
  const [reason, setReason] = useState(charges.manual_reason ?? "");
  const save = useBookingWrite(
    (value: { manual_total: string | null; reason?: string }) =>
      rentalsApi.setPrice(booking.id, value),
  );
  const discard = useDiscardGuard(
    total !== initial || reason !== (charges.manual_reason ?? ""),
    onClose,
    t("price.rentalPrice"),
  );
  const typed = typedAmount(total);
  const countedDays = t("counted.days", { count: charges.days });

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="lg"
      aria-label={t("price.rentalPrice")}
    >
      <SheetHeader
        title={t("price.rentalPrice")}
        onClose={discard.requestClose}
      />
      <SheetBody className="p-5">
        <div className="flex flex-col gap-3">
          <Input
            label={t("price.rentalPrice")}
            inputMode="decimal"
            required
            value={total}
            onChange={(event) => setTotal(event.target.value)}
            error={typed === undefined ? t("prices.notAnAmount") : undefined}
          />
          <Input
            label={t("price.reason")}
            required
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-on-muted tabular-nums">
              {t("price.computed", {
                amount: money(charges.computed_total, charges.currency),
                days: countedDays,
              })}
            </span>
            {charges.manual_total != null ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({ manual_total: null }, { onSuccess: onClose })
                }
              >
                {t("price.backToComputed")}
              </Button>
            ) : null}
          </div>
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            type="button"
            variant="outline"
            onClick={discard.requestClose}
          >
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!typed || !reason.trim()}
            isLoading={save.isPending}
            onClick={() => {
              if (!typed) return;
              save.mutate(
                { manual_total: typed, reason: reason.trim() },
                { onSuccess: onClose },
              );
            }}
          >
            {t("price.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}

/**
 * Cancelling the late fee, with why. The button that changes nothing reads "Keep
 * the fee": a plain "Cancel" beside "Cancel the fee" would read as its twin.
 */
export function CancelLateFeeSheet({
  booking,
  amount,
  onClose,
}: {
  booking: Booking;
  amount: string;
  onClose: () => void;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  const [reason, setReason] = useState("");
  const cancel = useBookingWrite((value: string) =>
    rentalsApi.cancelLateFee(booking.id, value),
  );
  const discard = useDiscardGuard(reason !== "", onClose, t("late.cancelling"));
  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="lg"
      aria-label={t("late.cancelling")}
    >
      <SheetHeader
        title={t("late.cancelTitle", {
          amount: money(amount, booking.charges?.currency),
        })}
        onClose={discard.requestClose}
      />
      <SheetBody className="p-5">
        <Input
          label={t("late.reason")}
          placeholder={t("late.reasonPlaceholder")}
          required
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            type="button"
            variant="outline"
            onClick={discard.requestClose}
          >
            {t("late.keep")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!reason.trim()}
            isLoading={cancel.isPending}
            onClick={() => cancel.mutate(reason.trim(), { onSuccess: onClose })}
          >
            {t("late.cancel")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}

/** The deposit given back: whole, or in part with why. */
export function ReturnDepositSheet({
  booking,
  held,
  onClose,
}: {
  booking: Booking;
  held: string;
  onClose: () => void;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  const currency = booking.charges?.currency;
  const initial = moneyForInput(held);
  const [amount, setAmount] = useState(initial);
  const [reason, setReason] = useState("");
  const save = useBookingWrite((value: { amount: string; reason?: string }) =>
    rentalsApi.returnDeposit(booking.id, value),
  );
  const discard = useDiscardGuard(
    amount !== initial || reason !== "",
    onClose,
    t("charges.returnDeposit"),
  );
  const typed = typedAmount(amount);
  // Counted in hundredths, where a float difference would not be exact.
  const kept = typed
    ? (Math.round(Number(held) * 100) - Math.round(Number(typed) * 100)) / 100
    : 0;
  const ready =
    Boolean(typed) && kept >= 0 && (!kept || Boolean(reason.trim()));
  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="lg"
      aria-label={t("charges.returnDeposit")}
    >
      <SheetHeader
        title={t("charges.returnDeposit")}
        onClose={discard.requestClose}
      />
      <SheetBody className="p-5">
        <div className="flex flex-col gap-3">
          <Input
            label={t("deposit.returning")}
            inputMode="decimal"
            required
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            error={
              typed === undefined
                ? t("prices.notAnAmount")
                : kept < 0
                  ? t("deposit.tooMuch")
                  : undefined
            }
          />
          {kept > 0 ? (
            <Input
              label={t("deposit.why")}
              required
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : null}
          <p className="m-0 text-sm text-on-muted tabular-nums">
            {t("deposit.summary", {
              held: money(held, currency),
              kept: money(Math.max(kept, 0), currency),
            })}
          </p>
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            type="button"
            variant="outline"
            onClick={discard.requestClose}
          >
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!ready}
            isLoading={save.isPending}
            onClick={() => {
              if (!typed) return;
              save.mutate(
                { amount: typed, reason: kept ? reason.trim() : undefined },
                { onSuccess: onClose },
              );
            }}
          >
            {t("deposit.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
