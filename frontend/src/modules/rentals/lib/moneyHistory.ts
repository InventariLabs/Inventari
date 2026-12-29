import type { TFunction } from "i18next";

import type { MoneyEvent } from "../api/rentals";

/** What one thing done about a booking's money and papers reads as. */
export function moneyEventText(
  t: TFunction<"rentals">,
  event: MoneyEvent,
  money: (amount: string) => string,
): { label: string; detail?: string | null } {
  const amount = event.amount == null ? "" : money(event.amount);
  switch (event.kind) {
    case "PRICE":
      // A price set by hand always says why; going back to the computed one does not.
      return event.reason
        ? {
            label: t("rentals:events.priceChanged", {
              previous: money(event.previous ?? "0"),
              amount,
            }),
            detail: event.reason,
          }
        : {
            label: t("rentals:events.priceComputed", {
              previous: money(event.previous ?? "0"),
              amount,
            }),
          };
    case "PAID":
      return { label: t("rentals:events.paid", { amount }) };
    case "UNPAID":
      return { label: t("rentals:events.unpaid") };
    case "DEPOSIT_TAKEN":
      return { label: t("rentals:events.depositTaken", { amount }) };
    case "DEPOSIT_RETURNED":
      return {
        label: t("rentals:events.depositReturned", { amount }),
        detail: event.reason
          ? t("rentals:charges.kept", {
              amount: money(event.kept ?? "0"),
              reason: event.reason,
            })
          : null,
      };
    case "LATE_FEE_CANCELLED":
      return {
        label: t("rentals:events.lateCancelled", { amount }),
        detail: event.reason,
      };
    case "TERMS":
      return { label: t("rentals:events.terms") };
    case "LINK_SENT":
      return { label: t("rentals:events.linkSent") };
    case "AGREEMENT_CONFIRMED":
      return { label: t("rentals:events.confirmed") };
    case "AGREEMENT_PROBLEM":
      return { label: t("rentals:events.problem") };
  }
}
