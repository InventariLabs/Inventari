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

/** What the client pays and leaves as deposit, a price typed by hand included. */
export function amountsOf(prices: CheckPrices, manual: ManualPrice | null) {
  const typed = manual ? typedAmount(manual.total) : null;
  const total = Number(typed ?? prices.total);
  return { total, deposit: depositFor(prices, total) };
}

/** The bill's foot: the total, the deposit taken at pickup and a price by hand. */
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
  const { total, deposit } = amountsOf(prices, manual);
  const days = t("counted.days", { count: prices.days });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3 border-t border-current pt-2">
        <span className="text-base font-semibold">{t("price.total")}</span>
        <span className="whitespace-nowrap text-xl font-semibold tabular-nums">
          {money(total, prices.currency)}
        </span>
      </div>
      {deposit > 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-gray-400 px-3 py-2">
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
      {manual ? (
        <>
          <Input
            label={t("price.rentalPrice")}
            inputMode="decimal"
            required
            value={manual.total}
            onChange={(event) =>
              onManual({ ...manual, total: event.target.value })
            }
            error={typed === undefined ? t("prices.notAnAmount") : undefined}
          />
          <Input
            label={t("price.reason")}
            required
            value={manual.reason}
            onChange={(event) =>
              onManual({ ...manual, reason: event.target.value })
            }
          />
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
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            onManual({ total: moneyForInput(prices.total), reason: "" })
          }
        >
          {t("price.change")}
        </Button>
      )}
    </div>
  );
}
