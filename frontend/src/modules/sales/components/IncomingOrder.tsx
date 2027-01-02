import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, XCircle } from "lucide-react";

import {
  AddRow,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DateInput,
  decimalForInput,
  FieldRow,
  FieldRows,
  FormSheetFooter,
  Input,
  LineRow,
  PageActions,
  RecordFrame,
  Sheet,
  SheetBody,
  SheetHeader,
  StatStrip,
  formatDateInZone,
  formatDateTime,
  formatQuantityLocalized,
  useCanWrite,
  useFormGuard,
  useModulePageHeader,
  useRecordOnPhone,
  currencySymbol,
  unitLabel,
  useOrganizationCurrency,
  typedDecimal,
  typedNumber,
  typedNumberError,
} from "@/module-sdk";

import type { AskedOrderLine, Order, OrderLine } from "../api/sales";
import { useOrderRefusal } from "../hooks/useOrderRefusal";
import { useOrderedSaves } from "../hooks/useOrderedSaves";
import {
  useAddLine,
  useConfirmOrder,
  useRemoveLine,
  useSupply,
} from "../hooks/useSales";
import { useMoney, useUnitMoney } from "../lib/money";
import { LinkNoEmailHint } from "./LinkNoEmailHint";
import { OrderHistory } from "./OrderHistory";
import { OrderTotalRow } from "./OrderTotalRow";
import { RefuseSheet } from "./RefuseSheet";
import { UrgentBadge } from "./Urgent";

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(0,2fr)_6rem_8rem_minmax(0,1.5fr)_6rem_4rem_7rem] lg:items-center lg:gap-3";

/** A quantity of three decimals at most, the way the API takes it. */
const quantityOf = (value: number) => String(Math.round(value * 1000) / 1000);

type Saves = ReturnType<typeof useOrderedSaves>;

/**
 * An order a customer sent, before the seller confirms it: what was asked beside what
 * will be confirmed. Fields save on blur, so the totals shown are the server's.
 */
export function IncomingOrder({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const confirm = useConfirmOrder();
  const onPhone = useRecordOnPhone();
  const saves = useOrderedSaves(order);
  const [refusing, setRefusing] = useState(false);
  const { after } = saves;
  useFormGuard(saves.unsaved, t("guardName"));
  const confirmOrder = confirm.mutate;
  const confirming = confirm.isPending || saves.settling;
  const { handleRefusal, refusalSheet } = useOrderRefusal(order.partner_id);
  const confirmWith = useCallback(
    (version: number) => {
      const vars = { id: order.id, version };
      confirmOrder(vars, {
        onError: (error) => handleRefusal(error, () => confirmOrder(vars)),
      });
    },
    [confirmOrder, handleRefusal, order.id],
  );

  useEffect(() => {
    setHeader({
      title: order.number,
      subtitle: t("incoming.sent", {
        who: order.partner_name ?? "—",
        when: formatDateTime(order.created_at),
      }),
      backTo: "/sales/orders",
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "refuse",
              label: t("incoming.refuse"),
              menuIcon: <XCircle size={16} />,
              role: "second",
              variant: "outline",
              onSelect: () => setRefusing(true),
            },
            {
              id: "confirm",
              label: t("incoming.confirm"),
              role: "next",
              variant: "primary",
              isLoading: confirming,
              onSelect: () => void after(confirmWith),
            },
          ]}
        />
      ) : undefined,
    });
  }, [setHeader, t, order, canWrite, after, confirmWith, confirming]);

  const badges = (
    <>
      <Badge variant="warning">{t("todoBadge.confirm")}</Badge>
      <Badge variant="outline">{t("incoming.viaLink")}</Badge>
      {order.urgent ? <UrgentBadge /> : null}
    </>
  );
  const nextStep = (
    <>
      <h2 className="m-0 mb-1 text-sm md:text-base font-semibold">
        {t("incoming.nextTitle")}
      </h2>
      <p className="m-0 text-sm text-on-secondary">
        {!canWrite
          ? t("incoming.nextReadOnly")
          : order.mails_customer
            ? t("incoming.next")
            : t("incoming.nextNoEmail")}
      </p>
      <Progress received={order.created_at} />
    </>
  );

  return (
    <>
      {onPhone ? (
        <>
          <RecordFrame data-testid="incoming-state">
            <div className="flex flex-wrap items-center gap-2 py-3">
              {badges}
            </div>
            <div className="py-3">{nextStep}</div>
          </RecordFrame>
          <LinkNoEmailHint order={order} />
          <IncomingFigures order={order} />
        </>
      ) : (
        <>
          <Card className="flex flex-wrap items-center gap-3 p-4">
            {badges}
          </Card>
          <LinkNoEmailHint order={order} />
          <Card className="p-4">{nextStep}</Card>
        </>
      )}
      <Details order={order} canWrite={canWrite} saves={saves} />
      <Lines order={order} canWrite={canWrite} saves={saves} />
      <OrderHistory order={order} />
      {refusing ? (
        <RefuseSheet order={order} onClose={() => setRefusing(false)} />
      ) : null}
      {refusalSheet}
    </>
  );
}

/** What the order comes to and the day it is wanted, on a phone. */
function IncomingFigures({ order }: { order: Order }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const wanted = order.asked?.wanted_date;
  return (
    <StatStrip
      items={[
        {
          key: "gross",
          label: t("detail.gross"),
          value: money(order.money.total_gross, order.currency),
        },
        {
          key: "wanted",
          label: t("incoming.wanted"),
          value: wanted
            ? formatDateInZone(wanted, undefined)
            : t("incoming.noDay"),
        },
      ]}
    />
  );
}

/** Where the order stands: it has only arrived. */
function Progress({ received }: { received: string }) {
  const { t } = useTranslation("sales");
  const steps = [
    [t("incoming.progress.received"), formatDateTime(received)],
    [t("incoming.progress.confirmed"), "—"],
    [t("incoming.progress.shipped"), "—"],
    [t("incoming.progress.closed"), "—"],
  ];
  return (
    <ol
      aria-label={t("incoming.progress.title")}
      className="m-0 mt-3 grid list-none grid-cols-2 gap-2 border-t border-border p-0 pt-3 text-sm sm:grid-cols-4"
    >
      {steps.map(([label, when], index) => (
        <li key={label} aria-current={index === 0 ? "step" : undefined}>
          <span className={index === 0 ? "block font-semibold" : "block"}>
            {label}
          </span>
          <span className="block text-on-muted">{when}</span>
        </li>
      ))}
    </ol>
  );
}

/** A day of the order, or the words for none. */
const dayOr = (value: string | null | undefined, none: string) =>
  value ? formatDateInZone(value, undefined) : none;

function Details({
  order,
  canWrite,
  saves,
}: {
  order: Order;
  canWrite: boolean;
  saves: Saves;
}) {
  const { t } = useTranslation("sales");
  const onPhone = useRecordOnPhone();
  const asked = order.asked;
  const priceList = order.lines.find((line) => line.price_source_name);
  const termsDays = order.payment_terms_days;
  const terms =
    termsDays == null ? null : t("detail.termsDays", { count: termsDays });
  const facts: Array<[string, string | null | undefined]> = [
    [t("incoming.customer"), order.partner_name],
    // On a phone the day is one of the figures above.
    [
      t("incoming.wanted"),
      onPhone ? null : dayOr(asked?.wanted_date, t("incoming.noDay")),
    ],
    [t("new.reference"), asked?.customer_reference || (onPhone ? null : "—")],
    [t("incoming.priceList"), priceList?.price_source_name],
    [
      t("incoming.payment"),
      terms && t("incoming.afterShipment", { days: terms }),
    ],
    [t("new.address"), order.delivery_address],
    [t("incoming.note"), asked?.note],
  ];
  if (onPhone) {
    return (
      <RecordFrame title={t("incoming.details")} data-testid="incoming-fields">
        <FieldRows
          fields={facts.map(([label, value]) => ({
            key: label,
            label,
            value: value && (
              <span className="whitespace-pre-line">{value}</span>
            ),
          }))}
        />
        <div className="flex flex-wrap items-end gap-3 py-3">
          <HeaderBoxes order={order} canWrite={canWrite} saves={saves} />
        </div>
      </RecordFrame>
    );
  }
  return (
    <Card className="p-4">
      <h2 className="m-0 mb-2 text-sm md:text-base font-semibold">
        {t("incoming.details")}
      </h2>
      <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt className="text-on-muted">{label}</dt>
              <dd className="m-0 whitespace-pre-line break-words">{value}</dd>
            </div>
          ))}
      </dl>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <HeaderBoxes order={order} canWrite={canWrite} saves={saves} />
      </div>
    </Card>
  );
}

/** The promised day and the exchange rate, each saved as it is given. */
function HeaderBoxes({
  order,
  canWrite,
  saves,
}: {
  order: Order;
  canWrite: boolean;
  saves: Saves;
}) {
  const { t } = useTranslation("sales");
  const headerOf = (box: "promised_date" | "exchange_rate") => {
    const entry = saves.pending(box);
    return {
      typed: entry && "header" in entry.change ? entry.change.header : order,
      failed: entry?.state === "failed",
    };
  };
  const promised = headerOf("promised_date");
  const exchange = headerOf("exchange_rate");
  // Turning a phone draws the box anew: it starts from what was typed.
  const [rate, setRate] = useState(() =>
    decimalForInput(exchange.typed.exchange_rate, 8),
  );
  const rateError = typedNumberError(rate);
  const { holdFor } = saves;
  useEffect(() => holdFor("rate", rateError), [holdFor, rateError]);
  const wanted = order.asked?.wanted_date;
  const leaveRate = () => {
    // Unreadable text stays in the box, under the reason.
    if (rateError) return;
    const value = typedDecimal(rate);
    if (!(Number(value) > 0)) {
      setRate(decimalForInput(exchange.typed.exchange_rate, 8));
      return;
    }
    saves.save(
      "exchange_rate",
      { header: { exchange_rate: value } },
      Number(value) === Number(order.exchange_rate),
    );
  };
  return (
    <>
      <div className="w-52">
        <DateInput
          label={t("incoming.promised")}
          value={promised.typed.promised_date ?? ""}
          error={
            promised.failed
              ? t("incoming.notSaved", {
                  value: dayOr(order.promised_date, t("incoming.noDay")),
                })
              : undefined
          }
          disabled={!canWrite}
          onChange={(value) =>
            saves.save(
              "promised_date",
              { header: { promised_date: value || null } },
              (value || null) === (order.promised_date ?? null),
            )
          }
        />
      </div>
      {wanted && wanted !== order.promised_date ? (
        <Badge variant="warning">{t("incoming.differs")}</Badge>
      ) : null}
      {order.currency ? (
        <div className="w-40">
          <Input
            label={t("incoming.rate", { currency: order.currency })}
            inputMode="decimal"
            value={rate}
            error={
              rateError ??
              (exchange.failed
                ? t("incoming.notSaved", {
                    value: decimalForInput(order.exchange_rate, 8) || "—",
                  })
                : undefined)
            }
            disabled={!canWrite}
            onChange={(event) => setRate(event.target.value)}
            onBlur={leaveRate}
          />
        </div>
      ) : null}
    </>
  );
}

function Lines({
  order,
  canWrite,
  saves,
}: {
  order: Order;
  canWrite: boolean;
  saves: Saves;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const onPhone = useRecordOnPhone();
  const remove = useRemoveLine();
  const [delivery, setDelivery] = useState(false);
  const [removing, setRemoving] = useState<OrderLine | null>(null);
  const asked = new Map(
    (order.asked?.lines ?? []).map((line) => [line.line_id, line]),
  );
  const takenOff = (order.asked?.lines ?? []).filter(
    (sent) => !order.lines.some((line) => line.id === sent.line_id),
  );
  const totals: Array<[string, string]> = [
    [t("detail.net"), order.money.total_net],
    [t("detail.tax"), order.money.total_tax],
    [t("detail.gross"), order.money.total_gross],
  ];
  const lines = order.lines.map((line) => (
    <Line
      key={line.id}
      order={order}
      line={line}
      asked={asked.get(line.id)}
      canWrite={canWrite}
      saves={saves}
      onRemove={() => setRemoving(line)}
    />
  ));
  const dialogs = (
    <>
      {delivery ? (
        <DeliverySheet order={order} onClose={() => setDelivery(false)} />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        title={t("incoming.removeTitle", { name: removing?.name ?? "" })}
        message={t("incoming.removeHint")}
        confirmLabel={t("common.remove")}
        variant="danger"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          await remove.mutateAsync({
            id: order.id,
            lineId: removing.id,
            version: order.version,
          });
          setRemoving(null);
        }}
      />
    </>
  );

  if (onPhone) {
    return (
      <RecordFrame
        title={t("incoming.lines", { count: order.lines.length })}
        data-testid="incoming-lines"
      >
        {lines}
        {takenOff.map((sent) => (
          <LineRow
            key={sent.line_id}
            name={<s className="font-normal text-on-muted">{sent.name}</s>}
            detail={
              <>
                {t("incoming.asked")}:{" "}
                {formatQuantityLocalized(t, sent.quantity, sent.unit)}
              </>
            }
            amount={<Badge variant="outline">{t("incoming.takenOff")}</Badge>}
          />
        ))}
        {canWrite ? (
          <AddRow
            label={t("incoming.addDelivery")}
            onClick={() => setDelivery(true)}
          />
        ) : null}
        <OrderTotalRow order={order} />
        {order.asked ? (
          <dl>
            <FieldRow label={t("incoming.customerSent")}>
              {money(order.asked.total_gross, order.currency)}
            </FieldRow>
          </dl>
        ) : null}
        {dialogs}
      </RecordFrame>
    );
  }

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("incoming.lines", { count: order.lines.length })}
        </h2>
        {canWrite ? (
          <Button variant="outline" onClick={() => setDelivery(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            {t("incoming.addDelivery")}
          </Button>
        ) : null}
      </div>
      <div
        aria-hidden="true"
        className={`hidden border-t border-border px-4 py-2 text-sm text-on-muted ${COLUMNS}`}
      >
        <span>{t("lines.product")}</span>
        <span>{t("incoming.asked")}</span>
        <span>{t("incoming.confirming")}</span>
        <span>{t("incoming.availability")}</span>
        <span className="text-right">{t("lines.netPrice")}</span>
        <span className="text-right">{t("incoming.vat")}</span>
        <span className="text-right">{t("detail.net")}</span>
      </div>
      <ul className="m-0 list-none p-0">
        {lines}
        {takenOff.map((sent) => (
          <li
            key={sent.line_id}
            className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 text-sm text-on-muted"
          >
            <s className="min-w-0 break-words">{sent.name}</s>
            <span>
              {t("incoming.asked")}:{" "}
              {formatQuantityLocalized(t, sent.quantity, sent.unit)}
            </span>
            <Badge variant="outline">{t("incoming.takenOff")}</Badge>
          </li>
        ))}
      </ul>
      <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-border px-4 py-3 text-sm">
        {totals.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-on-muted">{label}</dt>
            <dd className="m-0 text-right font-semibold tabular-nums">
              {money(value, order.currency)}
            </dd>
          </div>
        ))}
        {order.asked ? (
          <>
            <dt className="text-on-muted">{t("incoming.customerSent")}</dt>
            <dd className="m-0 text-right tabular-nums text-on-muted">
              {money(order.asked.total_gross, order.currency)}
            </dd>
          </>
        ) : null}
      </dl>
      {dialogs}
    </Card>
  );
}

/** What sets a line apart from the plain ones: its price break, or that the
 * seller added it. */
function LineBadges({
  line,
  asked,
}: {
  line: OrderLine;
  asked: AskedOrderLine | undefined;
}) {
  const { t } = useTranslation("sales");
  return (
    <>
      {asked?.price_from_quantity ? (
        <Badge variant="info">
          {t("incoming.priceFrom", {
            quantity: formatQuantityLocalized(
              t,
              asked.price_from_quantity,
              line.unit,
            ),
          })}
        </Badge>
      ) : null}
      {!asked ? <Badge variant="outline">{t("incoming.added")}</Badge> : null}
    </>
  );
}

function Line({
  order,
  line,
  asked,
  canWrite,
  saves,
  onRemove,
}: {
  order: Order;
  line: OrderLine;
  asked: AskedOrderLine | undefined;
  canWrite: boolean;
  saves: Saves;
  onRemove: () => void;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const unitPrice = useUnitMoney();
  const onPhone = useRecordOnPhone();
  const quantity = Number(line.quantity);
  const supply = useSupply(
    line.product_template_id ?? "",
    order.dispatch_location_id,
    line.is_stock,
    order.partner_id ?? undefined,
    order.promised_date ?? undefined,
  );
  const available = supply.data ? Number(supply.data.available) : null;
  const {
    typed,
    save: saveQuantity,
    problem,
    boxProblem,
  } = useConfirmedQuantity(line, saves);
  const label = "text-on-muted lg:hidden";
  const askedQuantity = asked
    ? formatQuantityLocalized(t, asked.quantity, asked.unit)
    : "—";
  const taxRate = line.tax_rate == null ? "—" : `${Number(line.tax_rate)}%`;
  const badges = <LineBadges line={line} asked={asked} />;
  const confirmed = canWrite ? (
    <QuantityField
      quantity={decimalForInput(typed)}
      problem={boxProblem}
      name={line.name}
      unit={line.unit}
      onSave={saveQuantity}
      box={line.id}
      holdFor={saves.holdFor}
    />
  ) : (
    formatQuantityLocalized(t, line.quantity, line.unit)
  );
  const availability = supply.isError ? (
    <span className="text-on-warning">{t("supply.failed")}</span>
  ) : supply.isLoading ? (
    <span role="status" aria-label={t("common:a11y.loading")}>
      …
    </span>
  ) : line.is_stock && available !== null ? (
    <Availability
      line={line}
      available={available}
      placeKnown={Boolean(supply.data?.dispatch_location_id)}
      quantity={quantity}
      planned={(supply.data?.sources.length ?? 0) > 0}
    />
  ) : (
    "—"
  );
  const shortage =
    asked && available !== null ? (
      <Shortage
        line={line}
        canWrite={canWrite}
        name={line.name}
        asked={Number(asked.quantity)}
        quantity={Number(typed)}
        available={available}
        onQuantity={(value) => saveQuantity(quantityOf(value))}
        onRemove={onRemove}
      />
    ) : null;
  const removeAdded =
    canWrite && !asked && order.lines.length > 1 ? (
      <Button
        variant="ghostDanger"
        size="sm"
        aria-label={t("lines.removeNamed", { name: line.name })}
        onClick={onRemove}
      >
        {t("common.remove")}
      </Button>
    ) : null;

  if (onPhone) {
    return (
      <div>
        <LineRow
          testId="incoming-line"
          name={line.name}
          detail={
            <>
              <span className="block">
                {t("incoming.asked")}: {askedQuantity}
              </span>
              <span className="block">
                {t("incoming.confirming")}:{" "}
                {formatQuantityLocalized(t, line.quantity, line.unit)}
              </span>
              {line.is_stock ? (
                <span className="block">{availability}</span>
              ) : null}
              {badges}
            </>
          }
          amount={money(line.line_net, order.currency)}
          amountDetail={t("detail.net")}
        >
          <dl className="divide-y divide-border">
            {canWrite ? (
              <FieldRow label={t("incoming.confirming")}>
                <span className="block w-36">{confirmed}</span>
              </FieldRow>
            ) : null}
            <FieldRow label={t("lines.netPrice")}>
              {unitPrice(line.unit_price, order.currency)}
            </FieldRow>
            <FieldRow label={t("incoming.vat")}>{taxRate}</FieldRow>
          </dl>
          {removeAdded}
        </LineRow>
        {/* A line the shelf cannot fill needs a decision, so its choices stay
            visible while the line is closed. */}
        <div className="pb-3 text-sm empty:hidden">
          <NotSaved typed={typed} unit={line.unit} problem={problem} />
          {shortage}
        </div>
      </div>
    );
  }

  return (
    <li className="border-t border-border px-4 py-3 text-sm">
      <div className={`flex flex-col gap-2 ${COLUMNS}`}>
        <span className="min-w-0 break-words">
          <span className="block font-semibold">{line.name}</span>
          {badges}
        </span>
        <span>
          <span className={label}>{t("incoming.asked")}: </span>
          {askedQuantity}
        </span>
        <span>
          <span className={label}>{t("incoming.confirming")}: </span>
          {confirmed}
        </span>
        <span>{availability}</span>
        <span className="lg:text-right tabular-nums">
          <span className={label}>{t("lines.netPrice")}: </span>
          {unitPrice(line.unit_price, order.currency)}
        </span>
        <span className="lg:text-right tabular-nums">
          <span className={label}>{t("incoming.vat")}: </span>
          {taxRate}
        </span>
        <span className="lg:text-right tabular-nums font-semibold">
          <span className={label}>{t("detail.net")}: </span>
          {money(line.line_net, order.currency)}
        </span>
      </div>
      {shortage}
      {removeAdded ? (
        <div className="mt-2 flex justify-end">{removeAdded}</div>
      ) : null}
    </li>
  );
}

/** What a line's quantity box holds, and why the order does not hold it. */
function useConfirmedQuantity(line: OrderLine, saves: Saves) {
  const { t } = useTranslation("sales");
  const onPhone = useRecordOnPhone();
  const entry = saves.pending(line.id);
  const typed =
    (entry && "line" in entry.change && entry.change.line.quantity) ||
    line.quantity;
  const save = (value: string) =>
    saves.save(
      line.id,
      { lineId: line.id, line: { quantity: value } },
      Number(value) === Number(line.quantity),
    );
  const problem =
    entry?.state === "failed"
      ? t("incoming.notSaved", {
          value: formatQuantityLocalized(t, line.quantity, line.unit),
        })
      : undefined;
  // A phone says it on the line, which may be closed, not in the box.
  return { typed, save, problem, boxProblem: onPhone ? undefined : problem };
}

/** On a phone: what was typed for a line, and that it is not saved. */
function NotSaved({
  typed,
  unit,
  problem,
}: {
  typed: string | number;
  unit: string | null | undefined;
  problem: string | undefined;
}) {
  const { t } = useTranslation("sales");
  if (!problem) return null;
  return (
    <p role="alert" className="m-0 text-on-danger">
      <span className="block">
        {t("incoming.confirming")}: {formatQuantityLocalized(t, typed, unit)}
      </span>
      {problem}
    </p>
  );
}

/** The confirmed quantity, saved when the field is left or Enter is pressed. */
function QuantityField({
  quantity,
  problem,
  name,
  unit,
  onSave,
  box,
  holdFor,
}: {
  quantity: string;
  /** Why the order does not hold what the box says. */
  problem: string | undefined;
  name: string;
  unit: string | null | undefined;
  onSave: (quantity: string) => void;
  box: string;
  holdFor: Saves["holdFor"];
}) {
  const { t } = useTranslation("sales");
  const [value, setValue] = useState(quantity);
  const [given, setGiven] = useState(quantity);
  if (given !== quantity) {
    setGiven(quantity);
    setValue(quantity);
  }
  const error = typedNumberError(value);
  useEffect(() => {
    holdFor(box, error);
    return () => holdFor(box, undefined);
  }, [holdFor, box, error]);
  const leave = () => {
    // Unreadable text stays in the box, under the reason.
    if (error) return;
    const next = typedDecimal(value);
    if (!(Number(next) > 0)) setValue(quantity);
    else onSave(next);
  };
  return (
    <Input
      aria-label={t("incoming.confirmingOf", { name })}
      inputMode="decimal"
      suffix={unitLabel(t, unit) || undefined}
      value={value}
      error={error ?? problem}
      onChange={(event) => setValue(event.target.value)}
      onBlur={leave}
      onKeyDown={(event) => {
        if (event.key === "Enter") leave();
      }}
    />
  );
}

function Availability({
  available,
  placeKnown,
  quantity,
  planned,
  line,
}: {
  available: number;
  placeKnown: boolean;
  quantity: number;
  planned: boolean;
  line: OrderLine;
}) {
  const { t } = useTranslation("sales");
  const shownQty = (value: number) =>
    formatQuantityLocalized(t, quantityOf(value), line.unit);
  if (available >= quantity) {
    return (
      <span className="text-on-muted">
        {placeKnown
          ? t("supply.onShelf", {
              available: shownQty(available),
              quantity: shownQty(quantity),
            })
          : t("supply.noPlace", { available: shownQty(available) })}
      </span>
    );
  }
  return (
    <span className="font-semibold text-on-warning">
      {available > 0
        ? t("supply.short", {
            available: shownQty(available),
            missing: shownQty(quantity - available),
          })
        : planned
          ? t("incoming.none")
          : t("incoming.nothingPlanned")}
    </span>
  );
}

/** What to do with a line the shelf cannot give in full as it was asked. */
function Shortage({
  canWrite,
  name,
  asked,
  quantity,
  available,
  onQuantity,
  onRemove,
  line,
}: {
  line: OrderLine;
  canWrite: boolean;
  name: string;
  asked: number;
  quantity: number;
  available: number;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("sales");
  const shownQty = (value: number) =>
    formatQuantityLocalized(t, quantityOf(value), line.unit);
  if (available >= asked) return null;
  const choices =
    available > 0
      ? [
          {
            label: t("supply.only", { available: shownQty(available) }),
            value: available,
          },
          {
            label: t("supply.backorder", {
              missing: shownQty(asked - available),
            }),
            value: asked,
          },
        ]
      : [{ label: t("incoming.separately"), value: asked }];
  return canWrite ? (
    <div
      role="group"
      aria-label={t("supply.choices", { name })}
      className="mt-2 flex flex-wrap items-center gap-2"
    >
      <span className="text-on-muted">{t("incoming.rest")}</span>
      {choices.map((choice) => (
        <Button
          key={choice.label}
          size="sm"
          variant={quantity === choice.value ? "success" : "outline"}
          aria-pressed={quantity === choice.value}
          onClick={() => onQuantity(choice.value)}
        >
          {choice.label}
        </Button>
      ))}
      {available > 0 ? null : (
        <Button
          size="sm"
          variant="ghostDanger"
          aria-label={t("lines.removeNamed", { name })}
          onClick={onRemove}
        >
          {t("incoming.removeLine")}
        </Button>
      )}
    </div>
  ) : null;
}

/** A delivery fee: a line that never reaches the WZ. */
function DeliverySheet({
  order,
  onClose,
}: {
  order: Order;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("sales");
  const add = useAddLine();
  const organizationCurrency = useOrganizationCurrency();
  const [price, setPrice] = useState("");
  const [tax, setTax] = useState("");
  useFormGuard(price !== "" || tax !== "", t("guardName"));
  const valid = typedNumber(price) >= 0 && !typedNumberError(tax);
  const save = () => {
    if (!valid) return;
    add.mutate(
      {
        id: order.id,
        version: order.version,
        line: {
          name: t("incoming.deliveryName"),
          is_stock: false,
          quantity: "1",
          unit_price: typedDecimal(price),
          discount_percent: "0",
          ...(typedDecimal(tax) ? { tax_rate: typedDecimal(tax) } : {}),
        },
      },
      { onSuccess: onClose },
    );
  };
  const title = t("incoming.addDelivery");
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-5">
          <Input
            label={t("incoming.deliveryPrice")}
            inputMode="decimal"
            suffix={currencySymbol(
              order.currency || organizationCurrency,
              i18n.language,
            )}
            value={price}
            error={typedNumberError(price)}
            onChange={(event) => setPrice(event.target.value)}
          />
          <Input
            label={t("incoming.deliveryTax")}
            description={t("incoming.deliveryTaxHint")}
            inputMode="decimal"
            value={tax}
            error={typedNumberError(tax)}
            onChange={(event) => setTax(event.target.value)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={add.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={title}
          submitDisabled={!valid}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}
