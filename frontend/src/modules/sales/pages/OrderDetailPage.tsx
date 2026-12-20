import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  LoadingSpinner,
  QueryError,
  ReadOnlyNotice,
  RecordNotFound,
  StaleRecordNotice,
  formatDateInZone,
  formatDateTime,
  formatQuantityLocalized,
  isNotFoundError,
  useCanWrite,
  useModulePageHeader,
} from "@/module-sdk";

import type { Order, OrderLine } from "../api/sales";
import { IncomingOrder } from "../components/IncomingOrder";
import { InvoiceCard } from "../components/InvoiceCard";
import {
  AddLinesSheet,
  ConfirmSheet,
  EndSheet,
  HeaderSheet,
  LineSheet,
  PaymentSheet,
} from "../components/OrderSheets";
import { OrderHistory } from "../components/OrderHistory";
import {
  OrderStateBadge,
  DocumentStateLabel,
  OriginLabel,
  PaymentStateBadge,
  PriceSource,
  ReserveLabel,
} from "../components/OrderStateBadge";
import { LinePromises, PromiseSheet } from "../components/Promises";
import { LinkNoEmailHint } from "../components/LinkNoEmailHint";
import { ReturnSheet, canComeBack } from "../components/ReturnSheet";
import { SalesTabs } from "../components/SalesTabs";
import { UrgentBadge } from "../components/Urgent";
import { useOrderRefusal } from "../hooks/useOrderRefusal";
import {
  useConfirmOrder,
  useOrder,
  useRemoveLine,
  useReserveOrder,
  useSendOrder,
} from "../hooks/useSales";
import { useMoney } from "../lib/money";

type Dialog =
  | { kind: "payment" }
  | { kind: "header" }
  | { kind: "addLines" }
  | { kind: "confirm" }
  | { kind: "return" }
  | { kind: "line"; line: OrderLine }
  | { kind: "promise"; line: OrderLine; quantity: number }
  | { kind: "end"; action: "cancel" | "close" | "refuse" };

/** A line's reserve badge: a sent-back draft covers what it names, not the rest. */
function reserveStateOf(line: OrderLine): string | null {
  if (!line.reserve_state) return null;
  const sentBack = Number(line.quantity_sent_back ?? 0);
  if (sentBack <= 0 || line.reserve_state !== "none") return line.reserve_state;
  const uncovered = Math.round(
    (Number(line.quantity) -
      Number(line.quantity_shipped) -
      Number(line.quantity_returned) -
      Number(line.quantity_reserved) -
      sentBack) *
      1000,
  );
  return uncovered > 0 ? "none" : null;
}

export default function OrderDetailPage() {
  const { id } = useParams();
  const { t } = useTranslation("sales");
  const order = useOrder(id);
  const retry = () => void order.refetch();
  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      <ReadOnlyNotice module="sales" />
      <StaleRecordNotice
        error={order.data ? order.error : null}
        onRetry={retry}
      />
      {order.data?.status === "AWAITING" && order.data.asked ? (
        <IncomingOrder key={order.data.id} order={order.data} />
      ) : order.data ? (
        <OrderBody order={order.data} />
      ) : order.isLoading ? (
        <LoadingSpinner />
      ) : order.isError && !isNotFoundError(order.error) ? (
        <QueryError
          error={order.error}
          title={t("detail.loadFailed")}
          message={t("detail.loadFailedHint")}
          onRetry={retry}
          backTo="/sales/orders"
          backLabel={t("detail.backToList")}
        />
      ) : (
        <RecordNotFound
          title={t("detail.notFound")}
          backTo="/sales/orders"
          backLabel={t("detail.backToList")}
        />
      )}
    </div>
  );
}

function OrderBody({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const confirm = useConfirmOrder();
  const reserve = useReserveOrder();
  const send = useSendOrder();
  const open = order.status === "OFFER" || order.status === "AWAITING";
  const confirmed = order.status === "CONFIRMED";
  const confirmOrder = confirm.mutate;
  const reserveOrder = reserve.mutate;
  const confirming = confirm.isPending;
  const sendOrder = send.mutate;
  const sentBack =
    confirmed && order.documents.some((doc) => doc.state === "sent_back");
  const waiting =
    confirmed && !sentBack && order.lines.some((l) => l.goods_available);
  const { handleRefusal, refusalSheet } = useOrderRefusal(order.partner_id);
  const handleConfirm = useCallback(
    (vars: { id: string; version?: number; validUntil?: string }) => {
      confirmOrder(vars, {
        onError: (error) => handleRefusal(error, () => confirmOrder(vars)),
      });
    },
    [confirmOrder, handleRefusal],
  );

  useEffect(() => {
    setHeader({
      title: order.number,
      subtitle: order.partner_name ?? undefined,
      backTo: "/sales/orders",
      actions: canWrite ? (
        <HeaderActions
          order={order}
          open={open}
          confirmed={confirmed}
          onDialog={setDialog}
          onConfirm={() =>
            handleConfirm({ id: order.id, version: order.version })
          }
          confirming={confirming}
          onSend={() => sendOrder(order.id)}
        />
      ) : undefined,
    });
  }, [
    setHeader,
    order,
    canWrite,
    open,
    confirmed,
    handleConfirm,
    confirming,
    sendOrder,
  ]);

  return (
    <>
      <StateCard order={order} />
      <LinkNoEmailHint order={order} />
      {sentBack ? (
        <Card className="p-4">
          <p className="m-0 text-sm">{t("detail.sentBackBlocks")}</p>
        </Card>
      ) : null}
      {waiting && canWrite ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="m-0 text-sm">{t("detail.goodsArrived")}</p>
          <Button
            variant="primary"
            isLoading={reserve.isPending}
            onClick={() =>
              reserveOrder(
                { id: order.id, version: order.version },
                {
                  onError: (error) =>
                    handleRefusal(error, () =>
                      reserveOrder({ id: order.id, version: order.version }),
                    ),
                },
              )
            }
          >
            {t("detail.reserveNow")}
          </Button>
        </Card>
      ) : null}
      <LinesCard order={order} canWrite={canWrite} onDialog={setDialog} />
      {open ? null : (
        <MoneyCard order={order} canWrite={canWrite} onDialog={setDialog} />
      )}
      <DocumentsCard order={order} />
      <HeaderCard order={order} />
      <OrderHistory order={order} />
      <InvoiceCard order={order} canWrite={canWrite} />
      {dialog?.kind === "payment" ? (
        <PaymentSheet order={order} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "header" ? (
        <HeaderSheet order={order} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "addLines" ? (
        <AddLinesSheet order={order} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "confirm" ? (
        <ConfirmSheet order={order} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "return" ? (
        <ReturnSheet order={order} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "promise" ? (
        <PromiseSheet
          order={order}
          line={dialog.line}
          quantity={dialog.quantity}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "line" ? (
        <LineSheet
          order={order}
          line={dialog.line}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "end" ? (
        <EndSheet
          order={order}
          action={dialog.action}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {refusalSheet}
    </>
  );
}

function HeaderActions({
  order,
  open,
  confirmed,
  onDialog,
  onConfirm,
  confirming,
  onSend,
}: {
  order: Order;
  open: boolean;
  confirmed: boolean;
  onDialog: (dialog: Dialog) => void;
  onConfirm: () => void;
  confirming: boolean;
  onSend: () => void;
}) {
  const { t } = useTranslation("sales");
  const ended = order.status === "CLOSED" || order.status === "CANCELLED";
  // Confirming an expired offer asks for the new date it stands until.
  const expired = order.shipping_state === "expired";
  return (
    <div className="flex flex-wrap gap-2">
      {open || confirmed ? (
        <Button variant="outline" onClick={() => onDialog({ kind: "header" })}>
          {t("detail.editHeader")}
        </Button>
      ) : null}
      {order.status === "AWAITING" ? (
        <Button
          variant="outline"
          onClick={() => onDialog({ kind: "end", action: "refuse" })}
        >
          {t("end.refuseTitle")}
        </Button>
      ) : null}
      {confirmed ? (
        <Button
          variant="outline"
          onClick={() => onDialog({ kind: "end", action: "close" })}
        >
          {t("end.closeTitle")}
        </Button>
      ) : null}
      {open || confirmed ? (
        <Button
          variant="outline"
          onClick={() => onDialog({ kind: "end", action: "cancel" })}
        >
          {t("end.cancelTitle")}
        </Button>
      ) : null}
      {!ended && order.status !== "AWAITING" ? (
        <Button variant="outline" onClick={onSend}>
          {t("detail.send")}
        </Button>
      ) : null}
      {open ? (
        <Button
          variant="primary"
          isLoading={confirming}
          onClick={expired ? () => onDialog({ kind: "confirm" }) : onConfirm}
        >
          {t("detail.confirm")}
        </Button>
      ) : null}
    </div>
  );
}

function StateCard({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  return (
    <Card className="flex flex-wrap items-center gap-3 p-4">
      {order.partner_name ? (
        <span className="min-w-0 break-words text-sm font-semibold text-on sm:hidden">
          {order.partner_name}
        </span>
      ) : null}
      <OrderStateBadge state={order.shipping_state} late={order.late} />
      {order.urgent ? <UrgentBadge /> : null}
      {order.status === "CONFIRMED" || order.status === "CLOSED" ? (
        <PaymentStateBadge state={order.money.payment_state} />
      ) : null}
      {order.origin !== "typed" ? (
        <Badge variant="outline">
          <OriginLabel origin={order.origin} />
        </Badge>
      ) : null}
      {order.valid_until ? (
        <span className="text-sm text-on-muted">
          {t("detail.validUntil", {
            date: formatDateInZone(order.valid_until, undefined),
          })}
        </span>
      ) : null}
      {order.ended_at ? (
        <span className="text-sm text-on-secondary">
          {t(
            order.ended_by === "customer"
              ? "detail.endedBy.customer"
              : "detail.endedBy.seller",
            { date: formatDateTime(order.ended_at) },
          )}
          {order.ended_reason ? ` — ${order.ended_reason}` : ""}
        </span>
      ) : null}
    </Card>
  );
}

function LinesCard({
  order,
  canWrite,
  onDialog,
}: {
  order: Order;
  canWrite: boolean;
  onDialog: (dialog: Dialog) => void;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const remove = useRemoveLine();
  const [removing, setRemoving] = useState<OrderLine | null>(null);
  /** A quantity with the unit the line is counted in: 3 packs read unlike 3 kg. */
  const qty = (line: OrderLine, value: string | null | undefined) =>
    formatQuantityLocalized(t, value, line.unit);
  const editable =
    canWrite && ["OFFER", "AWAITING", "CONFIRMED"].includes(order.status);
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <h2 className="m-0 text-base font-semibold">{t("detail.lines")}</h2>
        <div className="flex flex-wrap gap-2">
          {canWrite && order.lines.some(canComeBack) ? (
            <Button
              variant="outline"
              onClick={() => onDialog({ kind: "return" })}
            >
              {t("detail.return")}
            </Button>
          ) : null}
          {editable ? (
            <Button
              variant="outline"
              onClick={() => onDialog({ kind: "addLines" })}
            >
              {t("detail.addLines")}
            </Button>
          ) : null}
        </div>
      </div>
      <ul className="m-0 mt-2 list-none p-0">
        {order.lines.map((line) => (
          <li
            key={line.id}
            className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3"
          >
            <span className="w-6 text-sm text-on-muted">
              {line.line_number}
            </span>
            <span className="min-w-0 flex-[1_1_220px]">
              <span className="block text-sm font-semibold">{line.name}</span>
              <span className="block text-sm text-on-muted">
                {t("detail.unitPrice", {
                  quantity: qty(line, line.quantity),
                  price: money(line.unit_price, order.currency),
                })}
                {line.price_source ? (
                  <>
                    {" · "}
                    <PriceSource
                      source={line.price_source}
                      name={line.price_source_name}
                    />
                  </>
                ) : null}
              </span>
              {line.is_stock && order.status === "CONFIRMED" ? (
                <span className="block text-sm text-on-secondary">
                  {t("detail.progress", {
                    shipped: qty(line, line.quantity_shipped),
                    reserved: qty(line, line.quantity_reserved),
                  })}
                </span>
              ) : null}
              {Number(line.quantity_returned) > 0 ? (
                <span className="block text-sm text-on-secondary">
                  {t("detail.returned", {
                    returned: qty(line, line.quantity_returned),
                  })}
                </span>
              ) : null}
              {line.short_dated ? (
                <span className="block text-sm text-on-warning">
                  {t("detail.shortDated", {
                    quantity: qty(line, line.short_dated),
                  })}
                </span>
              ) : null}
            </span>
            {reserveStateOf(line) ? (
              <Badge
                variant={
                  reserveStateOf(line) === "full" ? "success" : "warning"
                }
              >
                <ReserveLabel state={reserveStateOf(line)!} />
              </Badge>
            ) : null}
            {editable ? (
              <span className="flex items-center gap-2">
                <Button
                  variant="outline"
                  aria-label={t("lines.editNamed", { name: line.name })}
                  onClick={() => onDialog({ kind: "line", line })}
                >
                  {t("common.edit")}
                </Button>
                {Number(line.quantity_shipped) === 0 &&
                Number(line.quantity_returned) === 0 ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="mx-1 h-5 w-px shrink-0 bg-border"
                    />
                    <Button
                      variant="ghostDanger"
                      aria-label={t("lines.removeNamed", { name: line.name })}
                      onClick={() => setRemoving(line)}
                    >
                      {t("common.remove")}
                    </Button>
                  </>
                ) : null}
              </span>
            ) : null}
            <span className="ml-auto w-28 shrink-0 text-right text-sm font-semibold tabular-nums">
              {money(line.line_gross, order.currency)}
              <span className="block font-normal text-on-muted">
                {t("detail.gross")}
              </span>
            </span>
            <LinePromises
              order={order}
              line={line}
              canWrite={canWrite}
              onFind={(quantity) =>
                onDialog({ kind: "promise", line, quantity })
              }
            />
          </li>
        ))}
      </ul>
      <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-border px-4 py-3 text-sm">
        <dt className="text-on-muted">{t("detail.net")}</dt>
        <dd className="m-0 text-right tabular-nums">
          {money(order.money.total_net, order.currency)}
        </dd>
        <dt className="text-on-muted">{t("detail.tax")}</dt>
        <dd className="m-0 text-right tabular-nums">
          {money(order.money.total_tax, order.currency)}
        </dd>
        <dt className="font-semibold">{t("detail.gross")}</dt>
        <dd className="m-0 text-right font-semibold tabular-nums">
          {money(order.money.total_gross, order.currency)}
        </dd>
      </dl>
      <ConfirmDialog
        open={removing !== null}
        title={t("lines.removeTitle", { name: removing?.name ?? "" })}
        message={t("lines.removeHint")}
        confirmLabel={t("common.remove")}
        onConfirm={async () => {
          if (!removing) return;
          await remove.mutateAsync({
            id: order.id,
            lineId: removing.id,
            version: order.version,
          });
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </Card>
  );
}

function MoneyCard({
  order,
  canWrite,
  onDialog,
}: {
  order: Order;
  canWrite: boolean;
  onDialog: (dialog: Dialog) => void;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const totals = order.money;
  const rows: Array<[string, string]> = [
    [t("detail.shippedValue"), money(totals.shipped_gross, order.currency)],
    [t("detail.paid"), money(totals.paid, order.currency)],
    [t("detail.owedNow"), money(totals.owed_now, order.currency)],
  ];
  if (Number(totals.balance_to_return) > 0) {
    rows.push([
      t("detail.balanceToReturn"),
      money(totals.balance_to_return, order.currency),
    ]);
  }
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <h2 className="m-0 text-base font-semibold">{t("detail.payments")}</h2>
        {canWrite ? (
          <Button
            variant="primary"
            onClick={() => onDialog({ kind: "payment" })}
          >
            {t("payment.record")}
          </Button>
        ) : null}
      </div>
      <p className="px-4 pb-2 pt-1 text-sm text-on-muted">
        {t("detail.paymentsHint")}
      </p>
      <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 px-4 pb-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-on-muted">{label}</dt>
            <dd className="m-0 text-right tabular-nums">{value}</dd>
          </div>
        ))}
        {totals.due_on ? (
          <>
            <dt className="text-on-muted">{t("detail.dueOn")}</dt>
            <dd className="m-0 text-right">
              {formatDateInZone(totals.due_on, undefined)}
            </dd>
          </>
        ) : null}
      </dl>
      {order.payments.length > 0 ? (
        <ul className="m-0 list-none border-t border-border p-0">
          {order.payments.map((payment) => (
            <li
              key={payment.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 text-sm last:border-b-0"
            >
              <span>
                {formatDateInZone(payment.paid_on, undefined)}
                {payment.method ? ` · ${payment.method}` : ""}
                {payment.note ? ` · ${payment.note}` : ""}
              </span>
              <span className="tabular-nums">
                {money(payment.amount, order.currency)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

function DocumentsCard({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  if (order.documents.length === 0) return null;
  return (
    <Card className="p-0">
      <h2 className="m-0 px-4 pt-4 text-base font-semibold">
        {t("detail.documents")}
      </h2>
      <ul className="m-0 mt-2 list-none p-0">
        {order.documents.map((doc) => (
          <li
            key={doc.document_id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3"
          >
            <Link
              to={`/warehouse/documents/${doc.document_id}`}
              className="text-sm font-semibold text-on-primary underline"
            >
              {doc.number ?? <DocumentStateLabel state={doc.state} />}
            </Link>
            <Badge
              variant={
                doc.state === "shipped" || doc.state === "returned"
                  ? "success"
                  : "info"
              }
            >
              <DocumentStateLabel state={doc.state} />
            </Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function HeaderCard({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const termsDays = order.payment_terms_days;
  const facts: Array<[string, string | null | undefined]> = [
    [
      t("new.promised"),
      order.promised_date
        ? formatDateInZone(order.promised_date, undefined)
        : null,
    ],
    [t("new.reference"), order.customer_reference],
    [
      t("new.terms"),
      termsDays == null ? null : t("detail.termsDays", { count: termsDays }),
    ],
    [t("new.address"), order.delivery_address],
    [
      t("detail.currency"),
      order.currency && order.exchange_rate
        ? `${order.currency} · ${order.exchange_rate}`
        : order.currency,
    ],
    [t("new.note"), order.note],
  ];
  return (
    <Card className="p-4">
      <h2 className="m-0 mb-2 text-base font-semibold">
        {t("detail.details")}
      </h2>
      <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt className="text-on-muted">{label}</dt>
              <dd className="m-0 whitespace-pre-line">{value}</dd>
            </div>
          ))}
      </dl>
    </Card>
  );
}
