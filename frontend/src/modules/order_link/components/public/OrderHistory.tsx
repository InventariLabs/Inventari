import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Card, formatQuantityLocale } from "@/module-public-sdk";

import type { PageOrder } from "../../api/publicOrder";
import { useRefusalText, useWithdrawOrder } from "../../hooks/usePublicOrder";
import { formatDay, formatMoney, formatStamp } from "../../lib/format";

const STATES = {
  waiting: "orders.states.waiting",
  confirmed: "orders.states.confirmed",
  partly_shipped: "orders.states.partly_shipped",
  shipped: "orders.states.shipped",
  closed: "orders.states.closed",
  refused: "orders.states.refused",
  withdrawn: "orders.states.withdrawn",
  cancelled: "orders.states.cancelled",
} as const;

/** Whether the seller confirmed something other than what was asked for. */
function changed(order: PageOrder): boolean {
  if (order.state === "waiting") return false;
  return (
    order.asked_total_gross !== null ||
    order.lines.some(
      (line) =>
        line.asked_quantity !== null && line.asked_quantity !== line.quantity,
    ) ||
    Boolean(
      order.promised_date &&
      order.wanted_date &&
      order.promised_date !== order.wanted_date,
    )
  );
}

/** A confirmed value, with the asked one struck through when they differ. */
function Answered({ value, asked }: { value: string; asked?: string | null }) {
  const { t } = useTranslation("order_link");
  if (!asked || asked === value) return <span>{value}</span>;
  return (
    <span className="inline-flex flex-wrap justify-end gap-x-2">
      <span className="font-semibold">{value}</span>
      <span className="sr-only">{t("orders.asked")}</span>
      <del className="text-on-muted">{asked}</del>
    </span>
  );
}

/** The order's lines, day, numbers and total, as confirmed beside as asked. */
export function OrderLines({ order }: { order: PageOrder }) {
  const { t, i18n } = useTranslation("order_link");
  const money = (amount: string) =>
    formatMoney(amount, order.currency, i18n.language);
  const amount = (quantity: string, unit: string | null) =>
    [formatQuantityLocale(quantity, 3, i18n.language), unit]
      .filter(Boolean)
      .join(" ");
  const day = order.promised_date ?? order.wanted_date;

  return (
    <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm tabular-nums">
      {order.lines.map((line, index) => (
        <div key={index} className="contents">
          <dt className="min-w-0 break-words">{line.name}</dt>
          <dd className="m-0 text-right">
            <Answered
              value={amount(line.quantity, line.unit)}
              asked={
                line.asked_quantity === null
                  ? null
                  : amount(line.asked_quantity, line.unit)
              }
            />
          </dd>
        </div>
      ))}
      {day ? (
        <>
          <dt className="text-on-muted">{t("orders.day")}</dt>
          <dd className="m-0 text-right">
            <Answered
              value={formatDay(day, i18n.language)}
              asked={
                order.promised_date && order.wanted_date
                  ? formatDay(order.wanted_date, i18n.language)
                  : null
              }
            />
          </dd>
        </>
      ) : null}
      {order.customer_reference ? (
        <>
          <dt className="text-on-muted">{t("orders.reference")}</dt>
          <dd className="m-0 break-all text-right">
            {order.customer_reference}
          </dd>
        </>
      ) : null}
      {order.note ? (
        <>
          <dt className="text-on-muted">{t("orders.note")}</dt>
          <dd className="m-0 whitespace-pre-line break-words text-right">
            {order.note}
          </dd>
        </>
      ) : null}
      <dt className="font-semibold">{t("orders.total")}</dt>
      <dd className="m-0 text-right font-semibold">
        <Answered
          value={money(order.total_gross)}
          asked={
            order.asked_total_gross === null
              ? null
              : money(order.asked_total_gross)
          }
        />
      </dd>
    </dl>
  );
}

/** Taking back a waiting order, asked twice; the second press does it. */
export function Withdraw({
  token,
  order,
}: {
  token: string;
  order: PageOrder;
}) {
  const { t } = useTranslation("order_link");
  const withdraw = useWithdrawOrder(token);
  const refusal = useRefusalText();
  const [asking, setAsking] = useState(false);

  if (order.state !== "waiting") return null;
  return (
    <div className="flex flex-col gap-2">
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-on">
            {t("orders.withdrawQuestion")}
          </span>
          <Button
            type="button"
            variant="ghostDanger"
            isLoading={withdraw.isPending}
            onClick={() => withdraw.mutate(order.id)}
          >
            {t("orders.withdrawYes")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setAsking(false)}
          >
            {t("orders.keep")}
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => setAsking(true)}
        >
          {t("orders.withdraw")}
        </Button>
      )}
      <p className="m-0 text-xs text-on-muted">{t("orders.canWithdraw")}</p>
      {withdraw.error ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {refusal(withdraw.error)}
        </p>
      ) : null}
    </div>
  );
}

/** When the order got to its state, as far as the page is told. */
function when(order: PageOrder, locale: string) {
  const stamp = (instant: string | null) =>
    instant ? formatStamp(instant, locale) : null;
  switch (order.state) {
    case "waiting":
      return { labelKey: "orders.sentAt", at: stamp(order.sent_at) } as const;
    case "confirmed":
    case "partly_shipped":
      return {
        labelKey: "orders.confirmedAt",
        at: stamp(order.confirmed_at),
      } as const;
    case "shipped":
    case "closed":
      return {
        labelKey: "orders.shippedOn",
        at: order.shipped_on ? formatDay(order.shipped_on, locale) : null,
      } as const;
    default:
      return { labelKey: "orders.endedAt", at: stamp(order.ended_at) } as const;
  }
}

/** The customer's orders, newest first as the server lists them. */
export function OrderHistory({
  token,
  orders,
}: {
  token: string;
  orders: PageOrder[];
}) {
  const { t, i18n } = useTranslation("order_link");

  if (orders.length === 0) return null;
  return (
    <Card className="flex flex-col p-4">
      <h2 className="m-0 text-base font-semibold">{t("orders.title")}</h2>
      <p className="m-0 text-xs text-on-muted">{t("orders.gross")}</p>
      <ul className="m-0 list-none p-0">
        {orders.map((order) => {
          const stamp = when(order, i18n.language);
          const day = order.promised_date ?? order.wanted_date;
          return (
            <li
              key={order.id}
              className="flex flex-col gap-2 border-b border-border py-3 last:border-b-0"
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                <span className="font-semibold">{order.number}</span>
                <span className="font-semibold text-on-secondary">
                  {t(STATES[order.state])}
                </span>
                {day &&
                (order.state === "waiting" || order.state === "confirmed") ? (
                  <span className="text-on-muted">
                    {t("orders.forDay", {
                      day: formatDay(day, i18n.language),
                    })}
                  </span>
                ) : null}
                {stamp.at ? (
                  <span className="text-on-muted">
                    {t(stamp.labelKey, { at: stamp.at })}
                  </span>
                ) : null}
                <span className="ml-auto tabular-nums">
                  {formatMoney(
                    order.total_gross,
                    order.currency,
                    i18n.language,
                  )}
                </span>
              </div>
              {order.reason ? (
                <p className="m-0 break-words text-sm text-on-secondary">
                  {t("orders.reason", { reason: order.reason })}
                </p>
              ) : null}
              {changed(order) ? (
                <>
                  <p className="m-0 text-sm font-semibold text-on-warning">
                    {t("orders.changed")}
                  </p>
                  <OrderLines order={order} />
                </>
              ) : (
                <details className="text-sm">
                  <summary className="flex min-h-11 cursor-pointer items-center text-on-muted md:min-h-0">
                    {t("orders.details")}
                  </summary>
                  <div className="pt-2">
                    <OrderLines order={order} />
                  </div>
                </details>
              )}
              <Withdraw token={token} order={order} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
