import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";

import { Button, Card, DateInput, extractApiError } from "@/module-public-sdk";

import {
  usePublicMoney,
  type Basket,
  type Catalogue,
  type Estimate,
} from "../../lib/customerPage";
import { chargedDays } from "../../lib/days";
import { CostSummary } from "./CostSummary";
import { Stepper } from "./Stepper";
import { ThingPicture } from "./ThingFacts";

/** The days and the things of a request, with what they would cost. */
export function RequestView({
  catalogue,
  basket,
  onBasket,
  estimate,
  error,
  onNext,
}: {
  catalogue: Catalogue;
  basket: Basket;
  onBasket: (basket: Basket) => void;
  estimate: Estimate | undefined;
  error: unknown;
  /** Left out on the screen that already asks for the details. */
  onNext?: () => void;
}) {
  const { t } = useTranslation("rentals");
  const money = usePublicMoney(estimate?.currency);
  const chosen = catalogue.things.filter(
    (thing) => thing.id in basket.quantities,
  );
  const short = estimate?.lines.some(
    (line) => line.free < (basket.quantities[line.thing_id] ?? 0),
  );

  function setQuantity(id: string, quantity: number) {
    const quantities = { ...basket.quantities, [id]: quantity };
    if (!quantity) delete quantities[id];
    onBasket({ ...basket, quantities });
  }

  return (
    <div className="flex flex-col gap-3 text-on">
      <h2 className="m-0 text-base md:text-lg font-semibold">
        {t("catalogue.yourRequest")}
      </h2>
      <div className="field-row grid grid-cols-2 gap-3">
        <DateInput
          label={t("catalogue.pickUp")}
          value={basket.start}
          min={catalogue.today}
          displayFormat="numeric"
          onChange={(start) => {
            if (!start) return;
            onBasket({
              ...basket,
              start,
              end: basket.end < start ? start : basket.end,
            });
          }}
        />
        <DateInput
          label={t("catalogue.return")}
          value={basket.end}
          min={basket.start}
          displayFormat="numeric"
          onChange={(end) => {
            if (end) onBasket({ ...basket, end });
          }}
        />
      </div>
      <p className="m-0 text-xs text-on-muted">
        {t("catalogue.sameHour", {
          count: chargedDays(basket.start, basket.end),
        })}
      </p>
      {chosen.length ? (
        <Card className="overflow-hidden p-0">
          <ul className="m-0 list-none divide-y divide-border p-0">
            {chosen.map((thing) => {
              const quantity = basket.quantities[thing.id];
              const line = estimate?.lines.find((l) => l.thing_id === thing.id);
              return (
                <li key={thing.id} className="flex gap-3 p-3">
                  <ThingPicture url={thing.picture_url} className="h-14 w-14" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="m-0 break-words text-sm font-semibold">
                      {thing.name}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Stepper
                          name={thing.name}
                          value={quantity}
                          min={1}
                          max={thing.units}
                          onChange={(value) => setQuantity(thing.id, value)}
                        />
                        <Button
                          type="button"
                          variant="ghostDanger"
                          size="icon"
                          aria-label={t("catalogue.remove", {
                            name: thing.name,
                          })}
                          onClick={() => setQuantity(thing.id, 0)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      {line?.amount == null ? null : (
                        <span className="whitespace-nowrap text-sm font-semibold tabular-nums">
                          {money(line.amount)}
                        </span>
                      )}
                    </div>
                    {line && line.free < quantity ? (
                      <p role="alert" className="m-0 text-sm text-on-warning">
                        {t("catalogue.onlyFree", { free: line.free })}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <p className="m-0 text-sm text-on-secondary">
          {t("catalogue.nothingChosen")}
        </p>
      )}
      {error ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {extractApiError(error, t("public.loadFailed"))}
        </p>
      ) : null}
      {chosen.length && estimate && catalogue.show_prices ? (
        <CostSummary estimate={estimate} />
      ) : null}
      {chosen.length && !catalogue.show_prices ? (
        <p className="m-0 rounded-lg bg-blue-50 p-3 text-sm text-on-info">
          {t("catalogue.priceLater")}
        </p>
      ) : null}
      {onNext && chosen.length ? (
        <Button
          saves
          type="button"
          variant="primary"
          className="w-full"
          disabled={short || !estimate}
          onClick={onNext}
        >
          {catalogue.show_prices
            ? t("catalogue.toDetails")
            : t("catalogue.toQuote")}
        </Button>
      ) : null}
    </div>
  );
}
