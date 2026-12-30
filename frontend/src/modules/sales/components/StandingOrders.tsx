import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DateInput,
  decimalForInput,
  moneyForInput,
  FormSheetFooter,
  Input,
  NativeSelect,
  QueryResult,
  Sheet,
  SheetBody,
  SheetHeader,
  formatDateInZone,
  useFormGuard,
} from "@/module-sdk";

import type { StandingOrder } from "../api/sales";
import {
  useRemoveStanding,
  useSaveStanding,
  useStandingOrders,
} from "../hooks/useSales";
import {
  emptyLine,
  lineNumberError,
  payloadOf,
  type LineDraft,
} from "../lib/lines";
import { formatQty } from "../lib/money";
import { OrderLinesEditor } from "./OrderLinesEditor";

/** Seven days read as a week: the interval in the unit a person would say. */
function intervalOf(days: number): {
  count: number;
  span: "days" | "weeks";
} {
  return days % 7 === 0
    ? { count: days / 7, span: "weeks" }
    : { count: days, span: "days" };
}

const EVERY_KEYS = {
  days: "standing.everyDays",
  weeks: "standing.everyWeeks",
} as const;

/** The orders written for a customer on their days. */
export function StandingOrders({
  partnerId,
  canWrite,
  currency,
}: {
  partnerId: string;
  canWrite: boolean;
  /** The customer's order currency, so the picker and the prices name it. */
  currency?: string;
}) {
  const { t } = useTranslation("sales");
  const standing = useStandingOrders(partnerId);
  // `null` writes a new one.
  const [editing, setEditing] = useState<StandingOrder | null | undefined>(
    undefined,
  );
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("standing.title")}
        </h2>
        {canWrite ? (
          <Button variant="outline" onClick={() => setEditing(null)}>
            {t("standing.add")}
          </Button>
        ) : null}
      </div>
      <QueryResult query={standing}>
        {(data) =>
          data.items.length === 0 ? (
            <p className="m-0 px-4 py-3 text-sm text-on-muted">
              {t("standing.none")}
            </p>
          ) : (
            <ul className="m-0 mt-2 list-none p-0">
              {data.items.map((order) => (
                <StandingRow
                  key={order.id}
                  order={order}
                  canWrite={canWrite}
                  onEdit={() => setEditing(order)}
                />
              ))}
            </ul>
          )
        }
      </QueryResult>
      {editing !== undefined ? (
        <StandingSheet
          partnerId={partnerId}
          currency={currency}
          order={editing}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </Card>
  );
}

function StandingRow({
  order,
  canWrite,
  onEdit,
}: {
  order: StandingOrder;
  canWrite: boolean;
  onEdit: () => void;
}) {
  const { t } = useTranslation("sales");
  const remove = useRemoveStanding();
  const [removing, setRemoving] = useState(false);
  const every = intervalOf(order.every_days);
  const goods = order.lines
    .map((line) => `${formatQty(line.quantity)} × ${line.name ?? ""}`)
    .join(", ");
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
      <span className="min-w-0 flex-[1_1_220px]">
        <span className="block text-sm font-semibold break-words">{goods}</span>
        <span className="block text-sm text-on-muted">
          {t(EVERY_KEYS[every.span], { count: every.count })}
          {order.ended
            ? null
            : ` · ${t("standing.next", { date: formatDateInZone(order.next_date, undefined) })}`}
          {order.end_date
            ? ` · ${t("standing.until", { date: formatDateInZone(order.end_date, undefined) })}`
            : null}
        </span>
        {order.problem ? (
          <span className="block text-sm text-on-warning">{order.problem}</span>
        ) : null}
      </span>
      {order.ended ? (
        <Badge variant="outline">{t("standing.ended")}</Badge>
      ) : null}
      {canWrite ? (
        <span className="flex items-center gap-2">
          <Button
            variant="outline"
            aria-label={t("standing.editNamed", { goods })}
            onClick={onEdit}
          >
            {t("common.edit")}
          </Button>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
          <Button
            variant="ghostDanger"
            aria-label={t("standing.removeNamed", { goods })}
            onClick={() => setRemoving(true)}
          >
            {t("common.remove")}
          </Button>
        </span>
      ) : null}
      <ConfirmDialog
        open={removing}
        variant="danger"
        title={t("standing.removeTitle")}
        message={t("standing.removeHint")}
        confirmLabel={t("common.remove")}
        onConfirm={() =>
          remove.mutate(order.id, { onSuccess: () => setRemoving(false) })
        }
        onCancel={() => setRemoving(false)}
      />
    </li>
  );
}

function draftsOf(order: StandingOrder | null): LineDraft[] {
  if (!order) return [emptyLine()];
  return order.lines.map((line) => ({
    ...emptyLine(line.product_template_id ? "product" : "service"),
    product: line.product_template_id
      ? {
          id: line.product_template_id,
          name: line.name ?? "",
          price: null,
          price_source: null,
        }
      : null,
    name: line.name ?? "",
    unitPrice: line.unit_price === null ? "" : moneyForInput(line.unit_price),
    quantity: decimalForInput(line.quantity),
  }));
}

/** What a standing order keeps of a typed line, or null while it cannot be sent. */
function standingLine(line: LineDraft) {
  const payload = payloadOf(line);
  if (!payload || lineNumberError(line)) return null;
  const { product_template_id, name, quantity, unit_price } = payload;
  return product_template_id
    ? { product_template_id, quantity }
    : { name, quantity, unit_price };
}

function StandingSheet({
  partnerId,
  currency,
  order,
  onClose,
}: {
  partnerId: string;
  currency?: string;
  order: StandingOrder | null;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const save = useSaveStanding(partnerId);
  const first = intervalOf(order?.every_days ?? 7);
  const [count, setCount] = useState(String(first.count));
  const [unit, setUnit] = useState(first.span);
  const [nextDate, setNextDate] = useState(order?.next_date ?? "");
  const [endDate, setEndDate] = useState(order?.end_date ?? "");
  const [lines, setLines] = useState<LineDraft[]>(() => draftsOf(order));
  const [touched, setTouched] = useState(false);
  useFormGuard(touched, t("guardName"));

  const everyDays = Number(count) * (unit === "weeks" ? 7 : 1);
  const payloads = lines.map(standingLine).filter((line) => line !== null);
  const valid =
    Number.isInteger(everyDays) &&
    everyDays >= 1 &&
    everyDays <= 365 &&
    nextDate !== "" &&
    (endDate === "" || endDate >= nextDate) &&
    payloads.length === lines.length;

  const missing = [
    count.trim() === "" && t("standing.every"),
    nextDate === "" && t("standing.nextDate"),
    payloads.length !== lines.length && t("standing.missingLines"),
  ].filter((field) => typeof field === "string");

  const submit = () => {
    if (!valid) return;
    save.mutate(
      {
        id: order?.id,
        data: {
          every_days: everyDays,
          next_date: nextDate,
          end_date: endDate || null,
          lines: payloads,
          version: order?.version,
        },
      },
      { onSuccess: onClose },
    );
  };
  const title = t(order ? "standing.editTitle" : "standing.add");

  return (
    <Sheet open onClose={onClose} maxWidth="2xl" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onChange={() => setTouched(true)}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-5">
          <p className="m-0 text-sm text-on-secondary">{t("standing.hint")}</p>
          <div className="field-row grid grid-cols-2 gap-3">
            <Input
              label={t("standing.every")}
              aria-required
              inputMode="numeric"
              value={count}
              onChange={(event) => setCount(event.target.value)}
            />
            <NativeSelect
              label={t("standing.unit")}
              value={unit}
              onChange={(event) =>
                setUnit(event.target.value as "days" | "weeks")
              }
            >
              <option value="days">
                {t("standing.units.days", { count: Number(count) || 0 })}
              </option>
              <option value="weeks">
                {t("standing.units.weeks", { count: Number(count) || 0 })}
              </option>
            </NativeSelect>
            <DateInput
              label={t("standing.nextDate")}
              required
              value={nextDate}
              onChange={(value) => {
                setTouched(true);
                setNextDate(value);
              }}
            />
            <DateInput
              label={t("standing.endDate")}
              value={endDate}
              onChange={(value) => {
                setTouched(true);
                setEndDate(value);
              }}
            />
          </div>
          <OrderLinesEditor
            standing
            lines={lines}
            partnerId={partnerId}
            currency={currency}
            onChange={(next) => {
              setTouched(true);
              setLines(next);
            }}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={save.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          submitDisabled={!valid}
          missing={missing}
          onCancel={onClose}
          onSubmit={submit}
        />
      </form>
    </Sheet>
  );
}
