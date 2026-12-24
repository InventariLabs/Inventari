import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Download } from "lucide-react";

import {
  Badge,
  Button,
  Card,
  cn,
  formatQuantityLocalized,
} from "@/module-public-sdk";

import type { PageOrder } from "../../api/publicOrder";
import {
  useDownload,
  useRefusalText,
  useWithdrawOrder,
} from "../../hooks/usePublicOrder";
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

const STATE_COLOURS = {
  waiting: "warning",
  confirmed: "info",
  partly_shipped: "info",
  shipped: "success",
  closed: "success",
  refused: "danger",
  withdrawn: "secondary",
  cancelled: "secondary",
} as const;

// Two lines on a narrow screen, one row of five columns on a wide one.
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_15rem]";

// Only an order the seller took on was answered; one that waits, or was
// withdrawn or refused, holds nothing to compare with what was asked.
const CONFIRMED = ["confirmed", "partly_shipped", "shipped", "closed"];

/** Whether the seller confirmed something other than what was asked for. */
function changed(order: PageOrder): boolean {
  if (!CONFIRMED.includes(order.state)) return false;
  return (
    totalChanged(order) ||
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

const totalChanged = (order: PageOrder) =>
  order.asked_total_gross !== null &&
  order.asked_total_gross !== order.total_gross;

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

/** What was confirmed differently, the asked value struck through beside it. */
function Changes({ order }: { order: PageOrder }) {
  const { t, i18n } = useTranslation("order_link");
  const money = (amount: string) =>
    formatMoney(amount, order.currency, i18n.language);

  return (
    <div className="flex flex-col gap-1 rounded-lg bg-amber-100 p-3 text-sm text-on">
      <p className="m-0 font-semibold text-on-warning">{t("orders.changed")}</p>
      {order.promised_date &&
      order.wanted_date &&
      order.promised_date !== order.wanted_date ? (
        <p className="m-0">
          {t("orders.day")}:{" "}
          <Answered
            value={formatDay(order.promised_date, i18n.language)}
            asked={formatDay(order.wanted_date, i18n.language)}
          />
        </p>
      ) : null}
      {order.lines.map((line, index) =>
        line.asked_quantity !== null &&
        line.asked_quantity !== line.quantity ? (
          <p key={index} className="m-0 break-words">
            {line.name}:{" "}
            <Answered
              value={formatQuantityLocalized(t, line.quantity, line.unit)}
              asked={formatQuantityLocalized(t, line.asked_quantity, line.unit)}
            />
          </p>
        ) : null,
      )}
      {totalChanged(order) && order.asked_total_gross !== null ? (
        <p className="m-0">
          {t("orders.total")}:{" "}
          <Answered
            value={money(order.total_gross)}
            asked={money(order.asked_total_gross)}
          />
        </p>
      ) : null}
    </div>
  );
}

const ENDED = ["refused", "withdrawn", "cancelled"];
const SENT_OUT = ["shipped", "closed"];

/** Whether money is owed on the order, was paid or comes back, by the seller's records. */
function Payment({ order, seller }: { order: PageOrder; seller: string }) {
  const { t, i18n } = useTranslation("order_link");
  const money = (amount: string) =>
    formatMoney(amount, order.currency, i18n.language);
  const paid =
    Number(order.paid) > 0 ? (
      <p className="m-0 text-on-muted">
        {t("orders.payment.paidSoFar", { amount: money(order.paid) })}
      </p>
    ) : null;

  if (Number(order.balance_to_return) > 0) {
    return (
      <p className="m-0 font-semibold">
        {t("orders.payment.toReturn", {
          amount: money(order.balance_to_return),
          seller,
        })}
      </p>
    );
  }
  if (Number(order.owed_now) > 0) {
    const amount = money(order.owed_now);
    return (
      <div className="flex flex-col gap-1">
        <p className="m-0 font-semibold text-on-warning">
          {order.due_on
            ? t("orders.payment.dueBy", {
                amount,
                day: formatDay(order.due_on, i18n.language),
              })
            : t("orders.payment.due", { amount })}
        </p>
        {paid}
        <p className="m-0 text-on-muted">
          {t("orders.payment.how", { seller })}
        </p>
      </div>
    );
  }
  if (order.payment_state === "paid") {
    return (
      <p className="m-0 font-semibold text-on-success">
        {t("orders.payment.paid")}
      </p>
    );
  }
  if (ENDED.includes(order.state) || Number(order.total_gross) === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1">
      <p className="m-0 text-on-secondary">
        {SENT_OUT.includes(order.state)
          ? t("orders.payment.nothing")
          : t("orders.payment.notYet")}
      </p>
      {paid}
    </div>
  );
}

/** One document of the order, saved as a file; a refusal is read under it. */
function DocumentButton({
  token,
  orderId,
  path,
  name,
  number,
}: {
  token: string;
  orderId: string;
  path: string;
  name: string;
  number: string;
}) {
  const download = useDownload(token, orderId);
  const refusal = useRefusalText();
  const label = `${name} (PDF)`;

  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        leftIcon={<Download size={14} />}
        aria-label={`${label}, ${number}`}
        isLoading={download.isPending}
        onClick={() =>
          download.mutate({
            path,
            filename: `${name} ${number.replace(/[^\p{L}\p{N}]+/gu, "-")}.pdf`,
          })
        }
      >
        {label}
      </Button>
      {download.error ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {refusal(download.error)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The confirmation while the order stands, and a packing list for each shipment
 * sent in packages, which stays after the rest of the order was cancelled.
 */
function Documents({ token, order }: { token: string; order: PageOrder }) {
  const { t } = useTranslation("order_link");
  const standing = CONFIRMED.includes(order.state);
  if (!standing && order.packing_lists.length === 0) return null;

  return (
    <div className="col-span-2 flex flex-wrap gap-2 py-1 lg:col-span-1 lg:col-start-5 lg:row-start-1 lg:flex-col lg:py-0">
      {standing ? (
        <DocumentButton
          token={token}
          orderId={order.id}
          path="confirmation"
          name={t("orders.confirmation")}
          number={order.number}
        />
      ) : null}
      {order.packing_lists.map((packed) => (
        <DocumentButton
          key={packed.document_id}
          token={token}
          orderId={order.id}
          path={`packing-lists/${packed.document_id}`}
          name={t("orders.packingList")}
          number={packed.number}
        />
      ))}
    </div>
  );
}

/** The order's lines with their amounts, then its day, notes and total. */
export function OrderLines({ order }: { order: PageOrder }) {
  const { t, i18n } = useTranslation("order_link");
  const money = (amount: string) =>
    formatMoney(amount, order.currency, i18n.language);
  const day = order.promised_date ?? order.wanted_date;

  return (
    <div className="flex flex-col gap-2 text-sm tabular-nums">
      <ul className="m-0 list-none p-0">
        {order.lines.map((line, index) => (
          <li
            key={index}
            className="flex items-baseline justify-between gap-3 border-b border-border py-2 last:border-b-0"
          >
            <span className="min-w-0 break-words">
              {formatQuantityLocalized(t, line.quantity, line.unit)} ×{" "}
              {line.name}
              {line.expected_on ? (
                <span className="block text-xs text-on-warning">
                  {t("orders.waitingForGoods", {
                    day: formatDay(line.expected_on, i18n.language),
                  })}
                </span>
              ) : null}
            </span>
            {line.line_gross !== null ? (
              <span className="shrink-0">{money(line.line_gross)}</span>
            ) : null}
          </li>
        ))}
      </ul>
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-border pt-2">
        {day ? (
          <>
            <dt className="text-on-muted">{t("orders.day")}</dt>
            <dd className="m-0">{formatDay(day, i18n.language)}</dd>
          </>
        ) : null}
        {order.customer_reference ? (
          <>
            <dt className="text-on-muted">{t("orders.reference")}</dt>
            <dd className="m-0 break-all">{order.customer_reference}</dd>
          </>
        ) : null}
        {order.note ? (
          <>
            <dt className="text-on-muted">{t("orders.note")}</dt>
            <dd className="m-0 whitespace-pre-line break-words">
              {order.note}
            </dd>
          </>
        ) : null}
        <dt className="text-on-muted">{t("orders.total")}</dt>
        <dd className="m-0 font-semibold">{money(order.total_gross)}</dd>
      </dl>
    </div>
  );
}

/**
 * What a waiting order allows: changing it, and taking it back. Withdrawing is
 * asked twice; the second press does it.
 */
export function WaitingActions({
  token,
  order,
  onChange,
  confirmWithdrawal,
}: {
  token: string;
  order: PageOrder;
  /** None where the order is already being changed. */
  onChange?: (order: PageOrder) => void;
  /** Where nothing else around says in words that the order was withdrawn. */
  confirmWithdrawal?: boolean;
}) {
  const { t } = useTranslation("order_link");
  const withdraw = useWithdrawOrder(token);
  const refusal = useRefusalText();
  const [asking, setAsking] = useState(false);

  // The refusal outlives the controls: a 409 refetches the order and it may
  // leave waiting, and the customer still has to read why it was not withdrawn.
  const refusalLine = withdraw.error ? (
    <p role="alert" className="m-0 text-sm text-on-danger">
      {refusal(withdraw.error)}
    </p>
  ) : null;
  if (order.state !== "waiting") {
    if (refusalLine || !confirmWithdrawal || !withdraw.isSuccess) {
      return refusalLine;
    }
    return (
      <p role="status" className="m-0 text-sm text-on">
        {t("sent.withdrawn", { number: order.number })}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {asking ? (
        // The question takes its own line, so the two answers stay together
        // on a phone, and each has an edge: a bare word reads as text.
        <div className="flex flex-col gap-2">
          <span className="text-sm text-on">
            {t("orders.withdrawQuestion")}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghostDanger"
              className="border border-red-200"
              isLoading={withdraw.isPending}
              onClick={() => withdraw.mutate(order.id)}
            >
              {t("orders.withdrawYes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAsking(false)}
            >
              {t("orders.keep")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {onChange ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => onChange(order)}
            >
              {t("orders.change")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={() => setAsking(true)}
          >
            {t("orders.withdraw")}
          </Button>
        </div>
      )}
      <p className="m-0 text-xs text-on-muted">{t("orders.canChange")}</p>
      {refusalLine}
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
    // The state beside it already says what happened; the day stands alone.
    case "shipped":
    case "closed":
      return {
        labelKey: "orders.endedAt",
        at: order.shipped_on ? formatDay(order.shipped_on, locale) : null,
      } as const;
    case "refused":
      return {
        labelKey: "orders.refusedAt",
        at: stamp(order.ended_at),
      } as const;
    case "withdrawn":
      return {
        labelKey: "orders.withdrawnAt",
        at: stamp(order.ended_at),
      } as const;
    case "cancelled":
      return {
        labelKey: "orders.cancelledAt",
        at: stamp(order.ended_at),
      } as const;
  }
}

/** The customer's orders, newest first as the server lists them. */
export function OrderHistory({
  token,
  seller,
  orders,
  taxed,
  shownAbove,
  title,
  onChange,
  changing,
}: {
  token: string;
  seller: string;
  orders: PageOrder[];
  /** Whether the seller adds tax, so the amounts are worth calling gross. */
  taxed: boolean;
  title?: string;
  onChange: (order: PageOrder) => void;
  /** The order the form is changing now. */
  changing?: string;
  /** The order already laid out above the list: its row only marks it. */
  shownAbove?: string;
}) {
  const { t, i18n } = useTranslation("order_link");

  if (orders.length === 0) return null;
  return (
    <Card className="flex flex-col p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-base font-semibold">
          {title ?? t("orders.title")}
        </h2>
        {taxed ? (
          <p className="m-0 text-xs text-on-muted">{t("orders.gross")}</p>
        ) : null}
      </div>
      <div
        aria-hidden
        className={cn(
          COLUMNS,
          "mt-2 hidden border-b border-border pb-1 text-xs uppercase text-on-muted lg:grid",
        )}
      >
        <span>{t("orders.columns.number")}</span>
        <span>{t("orders.columns.day")}</span>
        <span>{t("orders.columns.state")}</span>
        <span className="text-right">{t("orders.columns.value")}</span>
      </div>
      <ul className="m-0 list-none p-0">
        {orders.map((order) => {
          const stamp = when(order, i18n.language);
          const day = order.promised_date ?? order.wanted_date;
          const value = formatMoney(
            order.total_gross,
            order.currency,
            i18n.language,
          );
          const dates = [
            day
              ? t("orders.forDay", { day: formatDay(day, i18n.language) })
              : null,
            stamp.at ? t(stamp.labelKey, { at: stamp.at }) : null,
          ];
          return (
            <li
              key={order.id}
              className={cn(
                "flex flex-col gap-2 border-b border-border py-3 last:border-b-0",
                order.id === shownAbove && "-mx-4 bg-surface-raised px-4",
              )}
            >
              <div className={cn(COLUMNS, "items-baseline text-sm")}>
                <span className="font-semibold">{order.number}</span>
                <Badge
                  variant={STATE_COLOURS[order.state]}
                  className="justify-self-end lg:col-start-3 lg:row-start-1 lg:justify-self-start"
                >
                  {t(STATES[order.state])}
                </Badge>
                <span className="text-on-muted lg:col-start-2 lg:row-start-1">
                  {dates.filter(Boolean).join(" · ")}
                </span>
                <span className="text-right tabular-nums lg:col-start-4 lg:row-start-1">
                  {ENDED.includes(order.state) ? (
                    <del className="text-on-muted">{value}</del>
                  ) : (
                    value
                  )}
                </span>
                <Documents token={token} order={order} />
              </div>
              <div className="text-sm tabular-nums empty:hidden">
                <Payment order={order} seller={seller} />
              </div>
              {order.reason ? (
                <p className="m-0 break-words rounded-lg bg-surface-raised p-3 text-sm text-on-secondary">
                  {t("orders.reason", { reason: order.reason })}
                </p>
              ) : null}
              {order.id === shownAbove ? null : (
                <>
                  {changed(order) ? <Changes order={order} /> : null}
                  <details className="group text-sm" open={changed(order)}>
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-on-muted md:min-h-0 [&::-webkit-details-marker]:hidden">
                      {t("orders.details")}
                      <ChevronDown
                        size={18}
                        aria-hidden="true"
                        className="shrink-0 text-on-muted transition-transform group-open:rotate-180"
                      />
                    </summary>
                    <div className="pt-2">
                      <OrderLines order={order} />
                    </div>
                  </details>
                  <WaitingActions
                    token={token}
                    order={order}
                    onChange={order.id === changing ? undefined : onChange}
                    confirmWithdrawal
                  />
                </>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
