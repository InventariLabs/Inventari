import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Badge,
  Button,
  Card,
  QueryResult,
  ReadOnlyNotice,
  downloadBlob,
  formatDateTime,
  useCanWrite,
  useModulePageHeader,
} from "@/module-sdk";

import { salesApi, type Order, type OrderLine } from "../api/sales";
import {
  AddLinesSheet,
  EndSheet,
  HeaderSheet,
  LineSheet,
  PaymentSheet,
} from "../components/OrderSheets";
import {
  OrderStateBadge,
  PaymentStateBadge,
} from "../components/OrderStateBadge";
import { SalesTabs } from "../components/SalesTabs";
import {
  useConfirmOrder,
  useOrder,
  useRemoveLine,
  useReserveOrder,
  useSendOrder,
} from "../hooks/useSales";
import { formatMoney, formatQty } from "../lib/money";

type Dialog =
  | { kind: "payment" }
  | { kind: "header" }
  | { kind: "addLines" }
  | { kind: "line"; line: OrderLine }
  | { kind: "end"; action: "cancel" | "close" | "refuse" };

export default function OrderDetailPage() {
  const { id } = useParams();
  const order = useOrder(id);
  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      <ReadOnlyNotice module="sales" />
      <QueryResult query={order}>
        {(data) => <OrderBody order={data} />}
      </QueryResult>
    </div>
  );
}

function OrderBody({ order }: { order: Order }) {
  const { t, i18n } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const confirm = useConfirmOrder();
  const reserve = useReserveOrder();
  const send = useSendOrder();
  const open = order.status === "OFFER" || order.status === "AWAITING";
  const confirmed = order.status === "CONFIRMED";
  const waiting = confirmed && order.lines.some((l) => l.goods_available);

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
            confirm.mutate({ id: order.id, version: order.version })
          }
          confirming={confirm.isPending}
          onSend={() => send.mutate(order.id)}
        />
      ) : undefined,
    });
  }, [setHeader, order, canWrite, open, confirmed, confirm, send]);

  return (
    <>
      <StateCard order={order} />
      {waiting && canWrite ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="m-0 text-sm">{t("detail.goodsArrived")}</p>
          <Button
            variant="primary"
            isLoading={reserve.isPending}
            onClick={() =>
              reserve.mutate({ id: order.id, version: order.version })
            }
          >
            {t("detail.reserveNow")}
          </Button>
        </Card>
      ) : null}
      <LinesCard
        order={order}
        canWrite={canWrite}
        onDialog={setDialog}
        locale={i18n.language}
      />
      {open ? null : (
        <MoneyCard
          order={order}
          canWrite={canWrite}
          onDialog={setDialog}
          locale={i18n.language}
        />
      )}
      <DocumentsCard order={order} />
      <HeaderCard order={order} />
      <InvoiceCard order={order} />
      {dialog?.kind === "payment" ? (
        <PaymentSheet order={order} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "header" ? (
        <HeaderSheet order={order} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "addLines" ? (
        <AddLinesSheet order={order} onClose={() => setDialog(null)} />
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
        <Button variant="primary" isLoading={confirming} onClick={onConfirm}>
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
      <OrderStateBadge state={order.shipping_state} late={order.late} />
      {order.status === "CONFIRMED" || order.status === "CLOSED" ? (
        <PaymentStateBadge state={order.money.payment_state} />
      ) : null}
      {order.origin !== "typed" ? (
        <Badge variant="outline">
          {t(`orders.origin.${order.origin}` as const)}
        </Badge>
      ) : null}
      {order.valid_until ? (
        <span className="text-sm text-on-muted">
          {t("detail.validUntil", { date: order.valid_until })}
        </span>
      ) : null}
      {order.ended_at ? (
        <span className="text-sm text-on-secondary">
          {t(
            `detail.endedBy.${order.ended_by === "customer" ? "customer" : "seller"}` as const,
            {
              date: formatDateTime(order.ended_at),
            },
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
  locale,
}: {
  order: Order;
  canWrite: boolean;
  onDialog: (dialog: Dialog) => void;
  locale: string;
}) {
  const { t } = useTranslation("sales");
  const remove = useRemoveLine();
  const editable =
    canWrite && ["OFFER", "AWAITING", "CONFIRMED"].includes(order.status);
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <h2 className="m-0 text-base font-semibold">{t("detail.lines")}</h2>
        {editable ? (
          <Button
            variant="outline"
            onClick={() => onDialog({ kind: "addLines" })}
          >
            {t("detail.addLines")}
          </Button>
        ) : null}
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
                {formatQty(line.quantity)} ×{" "}
                {formatMoney(line.unit_price, order.currency, locale)}
                {line.price_source
                  ? ` · ${t(`lines.source.${line.price_source}` as const, { name: line.price_source_name ?? "" })}`
                  : ""}
              </span>
              {line.is_stock && order.status === "CONFIRMED" ? (
                <span className="block text-sm text-on-secondary">
                  {t("detail.progress", {
                    shipped: formatQty(line.quantity_shipped),
                    reserved: formatQty(line.quantity_reserved),
                  })}
                </span>
              ) : null}
            </span>
            {line.reserve_state ? (
              <Badge
                variant={line.reserve_state === "full" ? "success" : "warning"}
              >
                {t(`lines.reserve.${line.reserve_state}` as const)}
              </Badge>
            ) : null}
            <span className="w-28 text-right text-sm font-semibold tabular-nums">
              {formatMoney(line.line_gross, order.currency, locale)}
            </span>
            {editable ? (
              <span className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => onDialog({ kind: "line", line })}
                >
                  {t("common.edit")}
                </Button>
                {Number(line.quantity_shipped) === 0 ? (
                  <Button
                    variant="outline"
                    isLoading={remove.isPending}
                    onClick={() =>
                      remove.mutate({
                        id: order.id,
                        lineId: line.id,
                        version: order.version,
                      })
                    }
                  >
                    {t("common.remove")}
                  </Button>
                ) : null}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-border px-4 py-3 text-sm">
        <dt className="text-on-muted">{t("detail.net")}</dt>
        <dd className="m-0 text-right tabular-nums">
          {formatMoney(order.money.total_net, order.currency, locale)}
        </dd>
        <dt className="text-on-muted">{t("detail.tax")}</dt>
        <dd className="m-0 text-right tabular-nums">
          {formatMoney(order.money.total_tax, order.currency, locale)}
        </dd>
        <dt className="font-semibold">{t("detail.gross")}</dt>
        <dd className="m-0 text-right font-semibold tabular-nums">
          {formatMoney(order.money.total_gross, order.currency, locale)}
        </dd>
      </dl>
    </Card>
  );
}

function MoneyCard({
  order,
  canWrite,
  onDialog,
  locale,
}: {
  order: Order;
  canWrite: boolean;
  onDialog: (dialog: Dialog) => void;
  locale: string;
}) {
  const { t } = useTranslation("sales");
  const money = order.money;
  const rows: Array<[string, string]> = [
    [
      t("detail.shippedValue"),
      formatMoney(money.shipped_gross, order.currency, locale),
    ],
    [t("detail.paid"), formatMoney(money.paid, order.currency, locale)],
    [t("detail.owedNow"), formatMoney(money.owed_now, order.currency, locale)],
  ];
  if (Number(money.balance_to_return) > 0) {
    rows.push([
      t("detail.balanceToReturn"),
      formatMoney(money.balance_to_return, order.currency, locale),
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
        {money.due_on ? (
          <>
            <dt className="text-on-muted">{t("detail.dueOn")}</dt>
            <dd className="m-0 text-right">{money.due_on}</dd>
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
                {payment.paid_on}
                {payment.method ? ` · ${payment.method}` : ""}
                {payment.note ? ` · ${payment.note}` : ""}
              </span>
              <span className="tabular-nums">
                {formatMoney(payment.amount, order.currency, locale)}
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
              {doc.number ?? t("detail.document")}
            </Link>
            <Badge variant={doc.state === "shipped" ? "success" : "info"}>
              {t(`documents.${doc.state}` as const)}
            </Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function HeaderCard({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const facts: Array<[string, string | null | undefined]> = [
    [t("new.promised"), order.promised_date],
    [t("new.reference"), order.customer_reference],
    [
      t("new.terms"),
      order.payment_terms_days == null
        ? null
        : t("detail.termsDays", { count: order.payment_terms_days }),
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

function InvoiceCard({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const [copied, setCopied] = useState(false);
  if (order.status === "OFFER" || order.status === "AWAITING") return null;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="m-0 text-base font-semibold">{t("invoice.title")}</h2>
      <p className="m-0 text-sm text-on-muted">{t("invoice.hint")}</p>
      {order.external_invoice_number ? (
        <p className="m-0 text-sm">
          {t("invoice.number")}:{" "}
          <strong>{order.external_invoice_number}</strong>
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={async () => {
            const data = await salesApi.invoiceData(order.id);
            await navigator.clipboard.writeText(data.text);
            setCopied(true);
          }}
        >
          {copied ? t("invoice.copied") : t("invoice.copy")}
        </Button>
        <Button
          variant="outline"
          onClick={async () =>
            downloadBlob(
              await salesApi.invoiceCsv(order.id),
              `${order.number.replace("/", "-")}.csv`,
            )
          }
        >
          {t("invoice.csv")}
        </Button>
        <Button
          variant="outline"
          onClick={async () =>
            downloadBlob(
              await salesApi.pdf(order.id),
              `${order.number.replace("/", "-")}.pdf`,
            )
          }
        >
          {t("invoice.pdf")}
        </Button>
      </div>
    </Card>
  );
}
