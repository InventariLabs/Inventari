import type { TFunction } from "i18next";

import type { Charges } from "../api/rentals";

/** Where the deposit stands: still to take, held, or given back. */
export function depositText(
  t: TFunction<"rentals">,
  deposit: NonNullable<Charges["deposit"]>,
  money: (value: string | number) => string,
  day: (at: string) => string,
): string {
  if (deposit.held == null) {
    return deposit.percent == null
      ? t("rentals:charges.notTaken")
      : t("rentals:charges.percentNotTaken", {
          percent: Number(deposit.percent),
        });
  }
  if (deposit.returned_at == null) {
    const taken = deposit.taken_at ? day(deposit.taken_at) : "";
    return [
      t("rentals:charges.takenOn", { date: taken }),
      deposit.taken_by_name,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const kept = deposit.kept_reason
    ? t("rentals:charges.kept", {
        amount: money(Number(deposit.held) - Number(deposit.returned)),
        reason: deposit.kept_reason,
      })
    : null;
  return [
    t("rentals:charges.returnedOn", {
      amount: money(deposit.returned ?? "0"),
      date: day(deposit.returned_at),
    }),
    deposit.returned_by_name,
    kept,
  ]
    .filter(Boolean)
    .join(" · ");
}
