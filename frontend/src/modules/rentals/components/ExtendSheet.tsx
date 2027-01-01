import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import {
  Button,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  extractApiError,
  extractApiErrorRows,
  useOrganizationTimezone,
} from "@/module-sdk";

import { rentalsApi, type Booking } from "../api/rentals";
import { isoToWall, wallTimeToIso } from "../lib/datetime";
import { DateTimeField } from "./DateTimeField";

export function ExtendSheet({
  booking,
  onClose,
  onDone,
}: {
  booking: Booking;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const initial = isoToWall(booking.ends_at, timezone);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [error, setError] = useState<string | null>(null);
  const endsAt = wallTimeToIso(date, time, timezone);
  const extend = useMutation({
    mutationFn: () => rentalsApi.extend(booking.id, endsAt),
    onSuccess: () => void onDone(),
    onError: (failure: unknown) => {
      setError(
        extractApiErrorRows(failure, "conflicts")?.length
          ? t("detail.extendBlocked")
          : extractApiError(failure, t("errors.generic")),
      );
    },
  });
  return (
    <Sheet open onClose={onClose} maxWidth="lg" aria-label={t("detail.extend")}>
      <SheetHeader title={t("detail.extend")} onClose={onClose} />
      <SheetBody className="p-5">
        <div className="flex flex-col gap-3">
          <DateTimeField
            id="extend-end"
            label={t("form.return")}
            date={date}
            time={time}
            onDateChange={(next) => {
              setDate(next);
              setError(null);
            }}
            onTimeChange={(next) => {
              setTime(next);
              setError(null);
            }}
            required
          />
          {booking.charges?.manual_total != null ? (
            <p className="m-0 text-sm text-on-warning">
              {t("detail.extendReprices")}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="m-0 text-sm text-on-danger">
              {error}
            </p>
          ) : null}
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!endsAt}
            isLoading={extend.isPending}
            onClick={() => extend.mutate()}
          >
            {t("detail.extendSave")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
