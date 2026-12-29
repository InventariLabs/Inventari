import { useTranslation } from "react-i18next";

import { Button, Input, moneyForInput } from "@/module-sdk";

import type { CheckPrices } from "../api/rentals";
import type { ManualPrice } from "../hooks/useBookingPrices";
import { typedAmount, useMoney } from "../lib/money";

/** The percentage deposit follows the price the client will pay. */
function depositFor(prices: CheckPrices, total: number): number {
  return prices.deposit_percent == null
    ? Number(prices.deposit)
    : Math.round(total * Number(prices.deposit_percent)) / 100;
}

/** What the booking being made will cost, and the deposit taken at pickup. */
export function PriceSection({
  prices,
  manual,
  onManual,
}: {
  /** Nothing is drawn until the lines have a price. */
  prices: CheckPrices | null;
  manual: ManualPrice | null;
  onManual: (value: ManualPrice | null) => void;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  if (!prices) return null;
  const typed = manual ? typedAmount(manual.total) : null;
  const total = Number(typed ?? prices.total);
  const deposit = depositFor(prices, total);
  const days = t("counted.days", { count: prices.days });
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2 text-sm font-semibold">{t("price.title")}</legend>
      <div className="flex flex-col gap-3 rounded-xl border border-border px-3.5 py-3">
        {manual ? (
          <>
            <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label={t("price.rentalPrice")}
                inputMode="decimal"
                required
                value={manual.total}
                onChange={(event) =>
                  onManual({ ...manual, total: event.target.value })
                }
                error={
                  typed === undefined ? t("prices.notAnAmount") : undefined
                }
              />
              <Input
                label={t("price.reason")}
                required
                value={manual.reason}
                onChange={(event) =>
                  onManual({ ...manual, reason: event.target.value })
                }
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-on-muted tabular-nums">
                {t("price.computed", {
                  amount: money(prices.total, prices.currency),
                  days,
                })}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onManual(null)}
              >
                {t("price.backToComputed")}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium">{t("price.rental")}</div>
              <div className="text-xs text-on-muted">{days}</div>
            </div>
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap text-sm font-semibold tabular-nums">
                {money(prices.total, prices.currency)}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  onManual({
                    total: moneyForInput(prices.total),
                    reason: "",
                  })
                }
              >
                {t("price.change")}
              </Button>
            </div>
          </div>
        )}
        {deposit > 0 ? (
          <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
            <div className="min-w-0">
              <div className="text-sm font-medium">{t("price.deposit")}</div>
              <div className="text-xs text-on-muted">
                {prices.deposit_percent == null
                  ? t("price.atPickup")
                  : t("price.percentAtPickup", {
                      percent: Number(prices.deposit_percent),
                    })}
              </div>
            </div>
            <span className="whitespace-nowrap text-sm font-semibold tabular-nums">
              {money(deposit, prices.currency)}
            </span>
          </div>
        ) : null}
      </div>
    </fieldset>
  );
}
