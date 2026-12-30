import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import {
  Button,
  Card,
  categoryLabel,
  extractApiError,
  LoadingSpinner,
  PUBLIC_LINK_HEADER,
  publicApi,
  queryKeys,
} from "@/module-public-sdk";

import { categoryKey } from "../../lib/categories";
import {
  CATALOGUE_API,
  usePublicMoney,
  type Basket,
  type Catalogue,
  type ThingDetail,
} from "../../lib/customerPage";
import { chargedDays, longRange } from "../../lib/days";
import { DaysCalendar } from "./DaysCalendar";
import { Stepper } from "./Stepper";
import { Availability, ThingPicture } from "./ThingFacts";
import { useEstimate } from "./useEstimate";

const PRICE_ROWS = ["hour", "day", "extra_day", "week", "month"] as const;

const PRICE_WORD = {
  hour: "catalogue.price.hour",
  day: "catalogue.price.day",
  extra_day: "catalogue.price.extra_day",
  week: "catalogue.price.week",
  month: "catalogue.price.month",
} as const;

/** One thing: what it is, what it costs, which days it is free, and how many. */
export function ThingView({
  token,
  thingId,
  catalogue,
  basket,
  onBasket,
  onAdded,
}: {
  token: string;
  thingId: string;
  catalogue: Catalogue;
  basket: Basket;
  onBasket: (basket: Basket) => void;
  onAdded: () => void;
}) {
  const { t } = useTranslation(["rentals", "categories", "common"]);
  const [month, setMonth] = useState(`${basket.start.slice(0, 7)}-01`);
  const detail = useQuery({
    queryKey: [
      ...queryKeys.publicPage.read("rentals", token),
      "thing",
      thingId,
      month,
    ],
    queryFn: async () =>
      (
        await publicApi.get<ThingDetail>(`${CATALOGUE_API}/things/${thingId}`, {
          params: { month },
          headers: { [PUBLIC_LINK_HEADER]: token },
        })
      ).data,
    // The month before stays on screen while the next one is read.
    placeholderData: (previous) => previous,
    retry: false,
  });
  if (detail.isPending) return <LoadingSpinner />;
  if (!detail.data) {
    return (
      <p role="alert" className="m-0 text-sm text-on-danger">
        {extractApiError(detail.error, t("public.loadFailed"))}
      </p>
    );
  }
  const thing = detail.data;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 text-on">
      <ThingPicture url={thing.picture_url} className="h-56 w-full" />
      <div>
        <h2 className="m-0 break-words text-lg font-semibold">{thing.name}</h2>
        {categoryKey(thing) ? (
          <p className="m-0 text-sm text-on-muted">
            {categoryLabel(t, thing.category_code, thing.category_name ?? "")}
          </p>
        ) : null}
        <Availability thing={thing} />
        {thing.description ? (
          <p className="m-0 mt-2 whitespace-pre-line break-words text-sm text-on-secondary">
            {thing.description}
          </p>
        ) : null}
      </div>
      <Prices thing={thing} currency={catalogue.currency} />
      <DaysCalendar
        month={month}
        onMonth={setMonth}
        today={catalogue.today}
        taken={thing.taken}
        start={basket.start}
        end={basket.end}
        onDays={(start, end) => onBasket({ ...basket, start, end })}
      />
      <HowMany
        token={token}
        thing={thing}
        showPrices={catalogue.show_prices}
        basket={basket}
        onBasket={onBasket}
        onAdded={onAdded}
      />
    </div>
  );
}

function Prices({
  thing,
  currency,
}: {
  thing: ThingDetail;
  currency: string | null | undefined;
}) {
  const { t } = useTranslation("rentals");
  const money = usePublicMoney(currency);
  const prices = thing.prices;
  if (!prices) return null;
  const deposit =
    prices.deposit_amount != null
      ? money(prices.deposit_amount)
      : prices.deposit_percent != null
        ? t("catalogue.price.percent", {
            percent: Number(prices.deposit_percent),
          })
        : null;
  return (
    <Card className="flex flex-col gap-2 p-4 text-sm">
      <h3 className="m-0 text-sm font-semibold">
        {t("catalogue.price.title")}
      </h3>
      <dl className="m-0 flex flex-col gap-2">
        {PRICE_ROWS.map((field) => {
          const value = prices[field];
          if (value == null) return null;
          return (
            <div key={field} className="flex justify-between gap-3">
              <dt>{t(PRICE_WORD[field])}</dt>
              <dd className="m-0 whitespace-nowrap tabular-nums">
                {money(value)}
              </dd>
            </div>
          );
        })}
        {deposit ? (
          <div className="border-t border-border pt-2">
            <div className="flex justify-between gap-3">
              <dt>{t("catalogue.deposit")}</dt>
              <dd className="m-0 whitespace-nowrap tabular-nums">{deposit}</dd>
            </div>
            <p className="m-0 text-xs text-on-muted">
              {t("catalogue.depositHint")}
            </p>
          </div>
        ) : null}
      </dl>
    </Card>
  );
}

function HowMany({
  token,
  thing,
  showPrices,
  basket,
  onBasket,
  onAdded,
}: {
  token: string;
  thing: ThingDetail;
  showPrices: boolean;
  basket: Basket;
  onBasket: (basket: Basket) => void;
  onAdded: () => void;
}) {
  const { t, i18n } = useTranslation("rentals");
  const [quantity, setQuantity] = useState(basket.quantities[thing.id] ?? 1);
  const estimate = useEstimate(token, basket.start, basket.end, [
    { thing_id: thing.id, quantity },
  ]);
  const money = usePublicMoney(estimate.data?.currency);
  const free = estimate.data?.lines[0]?.free;
  const short = free !== undefined && free < quantity;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm">{t("catalogue.howMany")}</span>
        <Stepper
          name={thing.name}
          value={quantity}
          min={1}
          max={thing.units}
          onChange={setQuantity}
        />
      </div>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-sm font-semibold">
            {longRange(basket.start, basket.end, i18n.language)}
          </p>
          <p className="m-0 text-xs text-on-muted">
            {t("catalogue.daysTimes", {
              count: chargedDays(basket.start, basket.end),
              quantity,
            })}
          </p>
        </div>
        {estimate.data?.total == null ? null : (
          <span className="whitespace-nowrap font-semibold tabular-nums">
            {money(estimate.data.total)}
          </span>
        )}
      </div>
      {short ? (
        <p role="alert" className="m-0 text-sm text-on-warning">
          {t("catalogue.onlyFree", { free })}
        </p>
      ) : null}
      {estimate.error ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {extractApiError(estimate.error, t("public.loadFailed"))}
        </p>
      ) : null}
      <Button
        type="button"
        variant="primary"
        className="w-full"
        disabled={short || !estimate.data}
        onClick={() => {
          onBasket({
            ...basket,
            quantities: { ...basket.quantities, [thing.id]: quantity },
          });
          onAdded();
        }}
      >
        {showPrices && !thing.priced
          ? t("catalogue.borrow")
          : t("catalogue.add")}
      </Button>
    </Card>
  );
}
