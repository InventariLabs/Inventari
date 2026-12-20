import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  DateInput,
  FormSheetFooter,
  Input,
  NativeSelect,
  QueryResult,
  Sheet,
  SheetBody,
  SheetHeader,
  formatDateInZone,
  formatQuantityLocalized,
  unitLabel,
  useFormGuard,
  useHasPermission,
} from "@/module-sdk";

import type { LinePromise, Order, OrderLine, Supply } from "../api/sales";
import {
  useAddPromise,
  useOrderFromSupplier,
  useRemovePromise,
  useSupply,
} from "../hooks/useSales";

const FROM_KEYS = {
  run: "promise.from.run",
  purchase: "promise.from.purchase",
} as const;

const OPTION_KEYS = {
  run: "promise.option.run",
  purchase: "promise.option.purchase",
} as const;

const kindOf = (sourceType: string) =>
  sourceType === "run" ? "run" : "purchase";

/** What a line waits for and from where, and what has changed about it. */
export function PromiseText({
  promise,
  unit,
}: {
  promise: LinePromise;
  /** The unit symbol of the line the promise is for, when the screen knows it. */
  unit?: string | null;
}) {
  const { t } = useTranslation("sales");
  const number = promise.source_number ?? "";
  const qty = (value: string | null) => formatQuantityLocalized(t, value, unit);
  const missing = qty(promise.missing);
  if (promise.status === "lost") {
    return (
      <span className="block text-sm text-on-warning">
        {promise.change === "cancelled"
          ? t("promise.cancelled", { number, missing })
          : t("promise.broughtShort", { number, missing })}
      </span>
    );
  }
  return (
    <>
      <span className="block text-sm text-on-secondary">
        {t(FROM_KEYS[kindOf(promise.source_type)], {
          quantity: qty(promise.quantity),
          number,
          date: promise.expected_date
            ? formatDateInZone(promise.expected_date, undefined)
            : "—",
        })}
      </span>
      {promise.change === "moved" ? (
        <span className="block text-sm text-on-warning">
          {t("promise.moved", {
            date: promise.previous_date
              ? formatDateInZone(promise.previous_date, undefined)
              : "—",
          })}
        </span>
      ) : null}
      {promise.change === "short" ? (
        <span className="block text-sm text-on-warning">
          {t("promise.short", { missing })}
        </span>
      ) : null}
    </>
  );
}

/** What of a confirmed line no WZ holds and no source was asked for. */
function unpromisedOf(line: OrderLine): number {
  const awaited = (line.promises ?? [])
    .filter((promise) => promise.status === "open")
    .reduce((sum, promise) => sum + Number(promise.quantity), 0);
  const unreserved =
    Number(line.quantity) -
    Number(line.quantity_shipped) -
    Number(line.quantity_returned) -
    Number(line.quantity_reserved) -
    Number(line.quantity_sent_back ?? 0);
  return Math.max(Math.round((unreserved - awaited) * 1000) / 1000, 0);
}

/** A line's promises on the order, and the way to promise what is still short. */
export function LinePromises({
  order,
  line,
  canWrite,
  onFind,
}: {
  order: Order;
  line: OrderLine;
  canWrite: boolean;
  onFind: (quantity: number) => void;
}) {
  const { t } = useTranslation("sales");
  const remove = useRemovePromise();
  const buy = useOrderFromSupplier();
  const mayBuy = useHasPermission("purchase_orders:write");
  const promises = line.promises ?? [];
  const short =
    order.status === "CONFIRMED" && line.is_stock && line.product_template_id
      ? unpromisedOf(line)
      : 0;
  if (promises.length === 0 && !(short > 0 && canWrite)) return null;
  return (
    <div className="flex w-full flex-col gap-2 pl-9">
      {promises.map((promise) => {
        // Said aloud, each button names the line and the source it acts on.
        const named = { name: line.name, number: promise.source_number ?? "" };
        return (
          <div
            key={promise.id}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span className="min-w-0">
              <PromiseText promise={promise} unit={line.unit} />
            </span>
            {canWrite ? (
              <Button
                size="sm"
                variant="outline"
                isLoading={remove.isPending}
                aria-label={
                  promise.status === "lost"
                    ? t("promise.dismissNamed", named)
                    : t("promise.withdrawNamed", named)
                }
                onClick={() =>
                  remove.mutate({
                    id: order.id,
                    promiseId: promise.id,
                    version: order.version,
                  })
                }
              >
                {promise.status === "lost"
                  ? t("promise.dismiss")
                  : t("promise.withdraw")}
              </Button>
            ) : null}
          </div>
        );
      })}
      {short > 0 && canWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => onFind(short)}>
            {t("promise.find", {
              quantity: formatQuantityLocalized(t, short, line.unit),
            })}
          </Button>
          {order.can_order_from_supplier && mayBuy ? (
            <Button
              size="sm"
              variant="outline"
              isLoading={buy.isPending}
              aria-label={t("promise.orderNamed", { name: line.name })}
              onClick={() =>
                buy.mutate({
                  id: order.id,
                  lineId: line.id,
                  version: order.version,
                })
              }
            >
              {t("promise.order", {
                quantity: formatQuantityLocalized(t, short, line.unit),
              })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Choosing the run or delivery the rest of a line comes from. */
export function PromiseSheet({
  order,
  line,
  quantity,
  onClose,
}: {
  order: Order;
  line: OrderLine;
  quantity: number;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const supply = useSupply(
    line.product_template_id ?? "",
    order.dispatch_location_id,
    true,
    order.partner_id ?? undefined,
    line.promised_date ?? order.promised_date ?? undefined,
  );
  const title = t("promise.sheetTitle", { name: line.name });
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <QueryResult query={supply}>
        {(data) => (
          <PromiseForm
            order={order}
            line={line}
            quantity={quantity}
            supply={data}
            onClose={onClose}
          />
        )}
      </QueryResult>
    </Sheet>
  );
}

const NEW_RUN = "new_run";

function PromiseForm({
  order,
  line,
  quantity,
  supply,
  onClose,
}: {
  order: Order;
  line: OrderLine;
  quantity: number;
  supply: Supply;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const add = useAddPromise();
  const [picked, setPicked] = useState("");
  const [typed, setTyped] = useState("");
  const [day, setDay] = useState("");
  useFormGuard(Boolean(picked || typed || day), t("guardName"));

  const choice =
    picked ||
    supply.sources[0]?.source_id ||
    (supply.can_plan_run ? NEW_RUN : "");
  const source = supply.sources.find((item) => item.source_id === choice);
  const most = source ? Math.min(quantity, Number(source.free)) : quantity;
  const amount = typed.trim().replace(",", ".") || String(most);
  const valid =
    Number(amount) > 0 && (choice === NEW_RUN ? day !== "" : Boolean(source));

  const save = () => {
    if (!valid) return;
    add.mutate(
      {
        id: order.id,
        lineId: line.id,
        data: {
          version: order.version,
          source_type: source ? kindOf(source.source_type) : NEW_RUN,
          source_id: source?.source_id ?? null,
          quantity: amount,
          day: source ? null : day,
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <SheetBody className="flex flex-col gap-4 p-5">
        {choice ? (
          <>
            <NativeSelect
              label={t("promise.sourceLabel")}
              value={choice}
              onChange={(event) => {
                setPicked(event.target.value);
                setTyped("");
              }}
            >
              {supply.sources.map((item) => (
                <option key={item.source_id} value={item.source_id}>
                  {t(OPTION_KEYS[kindOf(item.source_type)], {
                    number: item.number ?? "",
                    date: formatDateInZone(item.day, undefined),
                    free: formatQuantityLocalized(t, item.free, line.unit),
                  })}
                </option>
              ))}
              {supply.can_plan_run ? (
                <option value={NEW_RUN}>{t("promise.newRun")}</option>
              ) : null}
            </NativeSelect>
            <Input
              label={t("lines.quantity")}
              inputMode="decimal"
              suffix={unitLabel(t, line.unit) || undefined}
              value={typed || String(most)}
              onChange={(event) => setTyped(event.target.value)}
            />
            {choice === NEW_RUN ? (
              <DateInput
                label={t("supply.runDay")}
                value={day}
                onChange={setDay}
              />
            ) : null}
          </>
        ) : (
          <p className="m-0 text-sm text-on-secondary">{t("promise.none")}</p>
        )}
      </SheetBody>
      <FormSheetFooter
        isPending={add.isPending}
        lineCount={0}
        cancelText={t("common.cancel")}
        submitText={t("promise.save")}
        submitDisabled={!valid}
        onCancel={onClose}
        onSubmit={save}
      />
    </form>
  );
}
