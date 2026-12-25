import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  CircleCheckBig,
  PackageCheck,
  Pencil,
  Send,
  Wallet,
  XCircle,
} from "lucide-react";

import {
  AddRow,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  FieldRows,
  LineRow,
  LinkRow,
  LoadingSpinner,
  PageActions,
  type PageAction,
  QueryError,
  ReadOnlyNotice,
  RecordFrame,
  RecordNotFound,
  StaleRecordNotice,
  StatStrip,
  formatDateInZone,
  formatDateTime,
  formatQuantityLocalized,
  isNotFoundError,
  useCanWrite,
  useHasPermission,
  useModulePageHeader,
  useRecordOnPhone,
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
import { OrderTotalRow } from "../components/OrderTotalRow";
import {
  DocumentStateLabel,
  LineStateBadge,
  OrderStateBadge,
  OriginLabel,
  PaymentMethodLabel,
  PaymentStateBadge,
  PriceSource,
} from "../components/OrderStateBadge";
import { MadeSheet } from "../components/MadeSheet";
import { LinePromises, PromiseSheet } from "../components/Promises";
import { LinkNoEmailHint } from "../components/LinkNoEmailHint";
import { ReturnSheet, canComeBack } from "../components/ReturnSheet";
import { UrgentBadge } from "../components/Urgent";
import { useOrderRefusal } from "../hooks/useOrderRefusal";
import {
  useConfirmOrder,
  useHandoverOrder,
  useOrder,
  useRemoveLine,
  useReserveOrder,
  useSendOrder,
} from "../hooks/useSales";
import { isPickup } from "../lib/fulfillments";
import { lineStateOf } from "../lib/lines";
import { useMoney } from "../lib/money";

type Dialog =
  | { kind: "payment" }
  | { kind: "header" }
  | { kind: "addLines" }
  | { kind: "confirm" }
  | { kind: "return" }
  | { kind: "made" }
  | { kind: "line"; line: OrderLine }
  | { kind: "promise"; line: OrderLine; quantity: number }
  | { kind: "end"; action: "cancel" | "close" | "refuse" };

export default function OrderDetailPage() {
  const { id } = useParams();
  const { t } = useTranslation("sales");
  const order = useOrder(id);
  const retry = () => void order.refetch();
  return (
    <div className="flex flex-col gap-5 max-md:gap-4">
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
          pageTitle={t("orders.title")}
          backTo="/sales/orders"
          backLabel={t("detail.backToList")}
        />
      )}
    </div>
  );
}

/** Whether a confirmed order holds, or can hold, something to hand over. */
function handoverAvailable(order: Order): boolean {
  if (order.status !== "CONFIRMED") return false;
  if (order.documents.some((doc) => doc.state === "sent_back")) return false;
  return order.lines.some(
    (line) =>
      line.is_stock &&
      (Number(line.quantity_reserved) > 0 ||
        Number(line.goods_available ?? 0) > 0),
  );
}

/**
 * The step that says the order's goods were made. It is offered while a line
 * lacks goods that neither a run nor a delivery is to bring, and due once
 * pressing it leads somewhere: to the hand-over, or to planning a run. In
 * between it only shows what the order waits for.
 */
function useMadeStep(order: Order): { canMake: boolean; makeDue: boolean } {
  const mayReceive = useHasPermission("warehouse:write");
  const mayPlan = useHasPermission("maker:write");
  const blocks = order.lines.flatMap((line) =>
    line.to_make ? [line.to_make.blocked ?? null] : [],
  );
  return {
    canMake: mayReceive && blocks.some((blocked) => blocked !== "promise"),
    makeDue:
      mayReceive &&
      blocks.length > 0 &&
      (blocks.every((blocked) => blocked === null) ||
        (mayPlan && blocks.includes("recipe"))),
  };
}

type Step =
  "confirm" | "send" | "refuse" | "handover" | "made" | "reserve" | "payment";

/**
 * The step that is due in the order's state, and the one beside it: what a
 * phone's bottom bar holds.
 */
function dueSteps(
  order: Order,
  canHandOver: boolean,
  makeDue: boolean,
  waiting: boolean,
): { next?: Step; second?: Step } {
  if (order.status === "OFFER") return { next: "confirm", second: "send" };
  if (order.status === "AWAITING") {
    return { next: "confirm", second: "refuse" };
  }
  if (canHandOver && makeDue) return { next: "handover", second: "made" };
  if (canHandOver) {
    return { next: "handover", second: waiting ? "reserve" : undefined };
  }
  if (makeDue) return { next: "made" };
  if (waiting) return { next: "reserve" };
  return Number(order.money.owed_now) > 0 ? { next: "payment" } : {};
}

function OrderBody({ order }: { order: Order }) {
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const confirm = useConfirmOrder();
  const reserve = useReserveOrder();
  const handover = useHandoverOrder();
  const send = useSendOrder();
  const open = order.status === "OFFER" || order.status === "AWAITING";
  const confirmed = order.status === "CONFIRMED";
  const confirmOrder = confirm.mutate;
  const reserveOrder = reserve.mutate;
  const handoverOrder = handover.mutate;
  const confirming = confirm.isPending;
  const handingOver = handover.isPending;
  const sendOrder = send.mutate;
  const sentBack =
    confirmed && order.documents.some((doc) => doc.state === "sent_back");
  const waiting =
    confirmed && !sentBack && order.lines.some((l) => l.goods_available);
  const canHandOver = handoverAvailable(order);
  const { canMake, makeDue } = useMadeStep(order);
  const due = dueSteps(order, canHandOver, makeDue, waiting);
  const { handleRefusal, refusalSheet } = useOrderRefusal(order.partner_id);
  const handleConfirm = useCallback(
    (vars: { id: string; version?: number; validUntil?: string }) => {
      confirmOrder(vars, {
        onError: (error) => handleRefusal(error, () => confirmOrder(vars)),
      });
    },
    [confirmOrder, handleRefusal],
  );
  const handleHandover = useCallback(() => {
    const vars = { id: order.id, version: order.version };
    handoverOrder(vars, {
      onError: (error) => handleRefusal(error, () => handoverOrder(vars)),
    });
  }, [handoverOrder, handleRefusal, order.id, order.version]);
  const reserving = reserve.isPending;
  const handleReserve = useCallback(() => {
    const vars = { id: order.id, version: order.version };
    reserveOrder(vars, {
      onError: (error) => handleRefusal(error, () => reserveOrder(vars)),
    });
  }, [reserveOrder, handleRefusal, order.id, order.version]);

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
          canHandOver={canHandOver}
          canMake={canMake}
          makeDue={makeDue}
          waiting={waiting}
          onReserve={handleReserve}
          reserving={reserving}
          onDialog={setDialog}
          onConfirm={() =>
            handleConfirm({ id: order.id, version: order.version })
          }
          onHandover={handleHandover}
          confirming={confirming}
          handingOver={handingOver}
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
    canHandOver,
    canMake,
    makeDue,
    waiting,
    handleConfirm,
    handleHandover,
    handleReserve,
    reserving,
    confirming,
    handingOver,
    sendOrder,
  ]);

  return (
    <>
      <OrderState
        order={order}
        sentBack={sentBack}
        goodsArrived={waiting && canWrite}
        reserving={reserving}
        onReserve={handleReserve}
      />
      <LinesCard order={order} canWrite={canWrite} onDialog={setDialog} />
      {open ? null : (
        <MoneyCard
          order={order}
          canWrite={canWrite}
          paymentInBar={due.next === "payment"}
          onDialog={setDialog}
        />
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
      {dialog ? (
        <SourceDialog
          order={order}
          dialog={dialog}
          canMake={canMake}
          onDialog={setDialog}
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

/** The sheets that say where goods the order lacks come from. */
function SourceDialog({
  order,
  dialog,
  canMake,
  onDialog,
}: {
  order: Order;
  dialog: Dialog;
  canMake: boolean;
  onDialog: (dialog: Dialog | null) => void;
}) {
  if (dialog.kind === "made" && canMake) {
    return (
      <MadeSheet
        order={order}
        onFindSource={(line, quantity) =>
          onDialog({ kind: "promise", line, quantity })
        }
        onClose={() => onDialog(null)}
      />
    );
  }
  if (dialog.kind === "promise") {
    return (
      <PromiseSheet
        order={order}
        line={dialog.line}
        quantity={dialog.quantity}
        onClose={() => onDialog(null)}
      />
    );
  }
  return null;
}

function HeaderActions({
  order,
  open,
  confirmed,
  canHandOver,
  canMake,
  makeDue,
  waiting,
  onDialog,
  onConfirm,
  onHandover,
  onReserve,
  confirming,
  handingOver,
  reserving,
  onSend,
}: {
  order: Order;
  open: boolean;
  confirmed: boolean;
  canHandOver: boolean;
  canMake: boolean;
  makeDue: boolean;
  waiting: boolean;
  onDialog: (dialog: Dialog) => void;
  onConfirm: () => void;
  onHandover: () => void;
  onReserve: () => void;
  confirming: boolean;
  handingOver: boolean;
  reserving: boolean;
  onSend: () => void;
}) {
  const { t } = useTranslation("sales");
  const ended = order.status === "CLOSED" || order.status === "CANCELLED";
  // Confirming an expired offer asks for the new date it stands until.
  const expired = order.shipping_state === "expired";
  const due = dueSteps(order, canHandOver, makeDue, waiting);
  const roleOf = (step: Step): PageAction["role"] => {
    if (due.next === step) return "next";
    return due.second === step ? "second" : undefined;
  };
  const step = (
    id: Step,
    action: Omit<PageAction, "id" | "role">,
  ): PageAction => ({ ...action, id, role: roleOf(id) });
  const offered: Array<PageAction | false> = [
    (open || confirmed) && {
      id: "edit",
      label: t("detail.editHeader"),
      menuIcon: <Pencil size={16} />,
      variant: "outline",
      onSelect: () => onDialog({ kind: "header" }),
    },
    confirmed &&
      canHandOver &&
      step("handover", {
        label: isPickup(order.fulfillment)
          ? t("detail.handoverPickup")
          : t("detail.handover"),
        variant: "primary",
        isLoading: handingOver,
        onSelect: onHandover,
      }),
    canMake &&
      step("made", {
        label: t("made.action"),
        menuIcon: <PackageCheck size={16} />,
        variant: due.next === "made" ? "primary" : "outline",
        onSelect: () => onDialog({ kind: "made" }),
      }),
    order.status === "AWAITING" &&
      step("refuse", {
        label: t("end.refuseTitle"),
        menuIcon: <XCircle size={16} />,
        variant: "outline",
        onSelect: () => onDialog({ kind: "end", action: "refuse" }),
      }),
    confirmed && {
      id: "close",
      label: t("end.closeTitle"),
      menuIcon: <CircleCheckBig size={16} />,
      variant: "outline",
      onSelect: () => onDialog({ kind: "end", action: "close" }),
    },
    (open || confirmed) && {
      id: "cancel",
      label: t("end.cancelTitle"),
      menuIcon: <XCircle size={16} />,
      variant: "outline",
      destructive: true,
      onSelect: () => onDialog({ kind: "end", action: "cancel" }),
    },
    !ended &&
      order.status !== "AWAITING" &&
      step("send", {
        label: t("detail.send"),
        menuIcon: <Send size={16} />,
        variant: "outline",
        onSelect: onSend,
      }),
    open &&
      step("confirm", {
        label: t("detail.confirm"),
        variant: "primary",
        isLoading: confirming,
        onSelect: expired ? () => onDialog({ kind: "confirm" }) : onConfirm,
      }),
    // These two have their button on the card they belong to from `md` up.
    waiting &&
      step("reserve", {
        label: t("detail.reserveNow"),
        only: "phone",
        isLoading: reserving,
        onSelect: onReserve,
      }),
    due.next === "payment" &&
      step("payment", {
        label: t("payment.record"),
        menuIcon: <Wallet size={16} />,
        only: "phone",
        onSelect: () => onDialog({ kind: "payment" }),
      }),
  ];
  return (
    <PageActions
      size="default"
      actions={offered.filter((action) => action !== false)}
    />
  );
}

/** Where the order stands, and what holds it up. */
function OrderState({
  order,
  sentBack,
  goodsArrived,
  reserving,
  onReserve,
}: {
  order: Order;
  sentBack: boolean;
  goodsArrived: boolean;
  reserving: boolean;
  onReserve: () => void;
}) {
  const { t } = useTranslation("sales");
  if (useRecordOnPhone()) {
    return (
      <StatePhone
        order={order}
        sentBack={sentBack}
        goodsArrived={goodsArrived}
      />
    );
  }
  return (
    <>
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <StateWords order={order} />
      </Card>
      <LinkNoEmailHint order={order} />
      {sentBack ? (
        <Card className="p-4">
          <p className="m-0 text-sm">{t("detail.sentBackBlocks")}</p>
        </Card>
      ) : null}
      {goodsArrived ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="m-0 text-sm">{t("detail.goodsArrived")}</p>
          <Button variant="primary" isLoading={reserving} onClick={onReserve}>
            {t("detail.reserveNow")}
          </Button>
        </Card>
      ) : null}
    </>
  );
}

/**
 * Where the order stands on a phone, with what holds it up, then its figures.
 * The step each notice asks for is in the bar at the bottom.
 */
function StatePhone({
  order,
  sentBack,
  goodsArrived,
}: {
  order: Order;
  sentBack: boolean;
  goodsArrived: boolean;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const open = order.status === "OFFER" || order.status === "AWAITING";
  const figures = [
    {
      key: "gross",
      label: t("detail.gross"),
      value: money(order.money.total_gross, order.currency),
    },
    {
      key: "owed",
      label: t("detail.owedNow"),
      value: money(order.money.owed_now, order.currency),
    },
  ];
  return (
    <>
      <RecordFrame data-testid="order-state">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
          <StateWords order={order} />
        </div>
        {sentBack ? (
          <p className="py-3 text-sm">{t("detail.sentBackBlocks")}</p>
        ) : null}
        {goodsArrived ? (
          <p className="py-3 text-sm">{t("detail.goodsArrived")}</p>
        ) : null}
      </RecordFrame>
      <LinkNoEmailHint order={order} />
      <StatStrip items={open ? figures.slice(0, 1) : figures} />
    </>
  );
}

/** The customer, the badges and the dates that say where the order stands. */
function StateWords({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  return (
    <>
      {order.partner_name ? (
        <span className="min-w-0 break-words text-sm font-semibold text-on sm:hidden">
          {order.partner_name}
        </span>
      ) : null}
      <OrderStateBadge
        state={order.shipping_state}
        late={order.late}
        fulfillment={order.fulfillment}
      />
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
    </>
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
  const onPhone = useRecordOnPhone();
  const editable =
    canWrite && ["OFFER", "AWAITING", "CONFIRMED"].includes(order.status);
  const canReturn = canWrite && order.lines.some(canComeBack);
  const removal = (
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
  );

  if (onPhone) {
    return (
      <RecordFrame
        title={t("detail.lines")}
        aside={
          canReturn ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDialog({ kind: "return" })}
            >
              {t("detail.return")}
            </Button>
          ) : undefined
        }
        data-testid="order-lines"
      >
        {order.lines.map((line) => (
          <LinePhone
            key={line.id}
            order={order}
            line={line}
            canWrite={canWrite}
            editable={editable}
            onDialog={onDialog}
            onRemove={() => setRemoving(line)}
          />
        ))}
        {editable ? (
          <AddRow
            label={t("detail.addLines")}
            onClick={() => onDialog({ kind: "addLines" })}
          />
        ) : null}
        <OrderTotalRow order={order} />
        {removal}
      </RecordFrame>
    );
  }

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <h2 className="m-0 text-base font-semibold">{t("detail.lines")}</h2>
        <div className="flex flex-wrap gap-2">
          {canReturn ? (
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
                <LinePrice order={order} line={line} />
              </span>
              <LineNotes order={order} line={line} />
            </span>
            {order.status === "CONFIRMED" && lineStateOf(line) ? (
              <LineStateBadge
                state={lineStateOf(line)!}
                fulfillment={order.fulfillment}
              />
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
                {isUntouched(line) ? (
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
      {removal}
    </Card>
  );
}

/** Nothing of the line has gone out or come back, so it can still go. */
const isUntouched = (line: OrderLine) =>
  Number(line.quantity_shipped) === 0 && Number(line.quantity_returned) === 0;

/** One line on a phone. What it waits for stays on screen; the edit opens. */
function LinePhone({
  order,
  line,
  canWrite,
  editable,
  onDialog,
  onRemove,
}: {
  order: Order;
  line: OrderLine;
  canWrite: boolean;
  editable: boolean;
  onDialog: (dialog: Dialog) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const state = order.status === "CONFIRMED" ? lineStateOf(line) : null;
  return (
    <div>
      <LineRow
        testId="order-line"
        lead={
          <span className="w-6 shrink-0 text-sm text-on-muted">
            {line.line_number}
          </span>
        }
        name={line.name}
        detail={<LinePrice order={order} line={line} />}
        amount={money(line.line_gross, order.currency)}
      >
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              aria-label={t("lines.editNamed", { name: line.name })}
              onClick={() => onDialog({ kind: "line", line })}
            >
              {t("common.edit")}
            </Button>
            {isUntouched(line) ? (
              <Button
                variant="ghostDanger"
                aria-label={t("lines.removeNamed", { name: line.name })}
                onClick={onRemove}
              >
                {t("common.remove")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </LineRow>
      <div className="space-y-2 pb-3 has-[>:first-child:empty:last-child]:hidden">
        <div className="pl-8 empty:hidden">
          {state ? (
            <LineStateBadge state={state} fulfillment={order.fulfillment} />
          ) : null}
          <LineNotes order={order} line={line} />
        </div>
        <LinePromises
          order={order}
          line={line}
          canWrite={canWrite}
          onFind={(quantity) => onDialog({ kind: "promise", line, quantity })}
        />
      </div>
    </div>
  );
}

/** How much of what at what price, and where the price came from. */
function LinePrice({ order, line }: { order: Order; line: OrderLine }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  return (
    <>
      {t("detail.unitPrice", {
        quantity: formatQuantityLocalized(t, line.quantity, line.unit),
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
    </>
  );
}

/** What went out, came back or runs short of a line. */
function LineNotes({ order, line }: { order: Order; line: OrderLine }) {
  const { t } = useTranslation("sales");
  /** A quantity with the unit the line is counted in: 3 packs read unlike 3 kg. */
  const qty = (value: string | null | undefined) =>
    formatQuantityLocalized(t, value, line.unit);
  return (
    <>
      {line.is_stock && order.status === "CONFIRMED" ? (
        <span className="block text-sm max-md:text-xs text-on-secondary">
          {isPickup(order.fulfillment)
            ? t("detail.progressPickup", {
                shipped: qty(line.quantity_shipped),
                reserved: qty(line.quantity_reserved),
              })
            : t("detail.progress", {
                shipped: qty(line.quantity_shipped),
                reserved: qty(line.quantity_reserved),
              })}
        </span>
      ) : null}
      {Number(line.quantity_returned) > 0 ? (
        <span className="block text-sm max-md:text-xs text-on-secondary">
          {t("detail.returned", {
            returned: qty(line.quantity_returned),
          })}
        </span>
      ) : null}
      {line.short_dated ? (
        <span className="block text-sm max-md:text-xs text-on-warning">
          {t("detail.shortDated", {
            quantity: qty(line.short_dated),
          })}
        </span>
      ) : null}
    </>
  );
}

function MoneyCard({
  order,
  canWrite,
  paymentInBar,
  onDialog,
}: {
  order: Order;
  canWrite: boolean;
  paymentInBar: boolean;
  onDialog: (dialog: Dialog) => void;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const totals = order.money;
  const onPhone = useRecordOnPhone();
  const rows: Array<[string, string]> = [
    [t("detail.shippedValue"), money(totals.shipped_gross, order.currency)],
    [t("detail.paid"), money(totals.paid, order.currency)],
    [t("detail.owedNow"), money(totals.owed_now, order.currency)],
  ];
  if (Number(totals.left_to_pay) !== Number(totals.owed_now)) {
    rows.push([
      t("detail.leftToPay"),
      money(totals.left_to_pay, order.currency),
    ]);
  }
  if (Number(totals.balance_to_return) > 0) {
    rows.push([
      t("detail.balanceToReturn"),
      money(totals.balance_to_return, order.currency),
    ]);
  }

  if (onPhone) {
    return (
      <RecordFrame title={t("detail.payments")} data-testid="order-payments">
        <p className="py-3 text-sm text-on-muted">{t("detail.paymentsHint")}</p>
        <FieldRows
          fields={[
            // What is owed now is one of the figures at the top.
            ...rows
              .filter(([label]) => label !== t("detail.owedNow"))
              .map(([label, value]) => ({ key: label, label, value })),
            {
              key: "due",
              label: t("detail.dueOn"),
              value:
                totals.due_on && formatDateInZone(totals.due_on, undefined),
            },
          ]}
        />
        {order.payments.map((payment) => (
          <LineRow
            key={payment.id}
            testId="order-payment"
            name={formatDateInZone(payment.paid_on, undefined)}
            detail={
              payment.method || payment.note ? (
                <>
                  {payment.method ? (
                    <PaymentMethodLabel method={payment.method} />
                  ) : null}
                  {payment.method && payment.note ? " · " : ""}
                  {payment.note}
                </>
              ) : undefined
            }
            amount={money(payment.amount, order.currency)}
          />
        ))}
        {canWrite && !paymentInBar ? (
          <AddRow
            label={t("payment.record")}
            onClick={() => onDialog({ kind: "payment" })}
          />
        ) : null}
      </RecordFrame>
    );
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
                {payment.method ? (
                  <>
                    {" · "}
                    <PaymentMethodLabel method={payment.method} />
                  </>
                ) : null}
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
  const onPhone = useRecordOnPhone();
  if (order.documents.length === 0) return null;
  const state = (doc: Order["documents"][number]) => (
    <Badge
      variant={
        doc.state === "shipped" ||
        doc.state === "returned" ||
        doc.state === "made"
          ? "success"
          : "info"
      }
    >
      <DocumentStateLabel state={doc.state} />
    </Badge>
  );
  if (onPhone) {
    return (
      <RecordFrame title={t("detail.documents")} data-testid="order-documents">
        {order.documents.map((doc) => (
          <LinkRow
            key={doc.document_id}
            title={doc.number ?? <DocumentStateLabel state={doc.state} />}
            amount={state(doc)}
            to={`/warehouse/documents/${doc.document_id}`}
          />
        ))}
      </RecordFrame>
    );
  }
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
            {state(doc)}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function HeaderCard({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const onPhone = useRecordOnPhone();
  const termsDays = order.payment_terms_days;
  const facts: Array<[string, string | null | undefined]> = [
    [
      t("new.fulfillment"),
      isPickup(order.fulfillment)
        ? t("new.fulfillments.pickup")
        : t("new.fulfillments.delivery"),
    ],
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
  if (onPhone) {
    return (
      <RecordFrame title={t("detail.details")} data-testid="order-fields">
        <FieldRows
          fields={facts.map(([label, value]) => ({
            key: label,
            label,
            value: value && (
              <span className="whitespace-pre-line">{value}</span>
            ),
          }))}
        />
      </RecordFrame>
    );
  }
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
