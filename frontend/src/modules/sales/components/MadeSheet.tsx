import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  DateInput,
  FormSheetFooter,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  formatQuantityLocalized,
  useFormGuard,
  useHasPermission,
} from "@/module-sdk";

import type { Order, OrderLine } from "../api/sales";
import { useHandoverOrder } from "../hooks/useSales";
import { PromiseText } from "./Promises";

type Missing = { line: OrderLine; need: NonNullable<OrderLine["to_make"]> };

function missingOf(order: Order): Missing[] {
  return order.lines.flatMap((line) =>
    line.to_make ? [{ line, need: line.to_make }] : [],
  );
}

/**
 * Finishing an order whose goods were made for it: what is about to be
 * recorded as received and what goes out. While production or a delivery is
 * still to bring part of the order, it lists every missing line and what each
 * one waits for instead.
 */
export function MadeSheet({
  order,
  onFindSource,
  onClose,
}: {
  order: Order;
  onFindSource: (line: OrderLine, quantity: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const missing = missingOf(order);
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={t("made.action")}>
      <SheetHeader title={t("made.action")} onClose={onClose} />
      {missing.some(({ need }) => need.blocked) ? (
        <WaitingGoods
          missing={missing}
          onFindSource={onFindSource}
          onClose={onClose}
        />
      ) : (
        <MadeForm order={order} missing={missing} onClose={onClose} />
      )}
    </Sheet>
  );
}

function WaitingGoods({
  missing,
  onFindSource,
  onClose,
}: {
  missing: Missing[];
  onFindSource: (line: OrderLine, quantity: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const mayPlan = useHasPermission("maker:write");
  const ready = missing.filter(({ need }) => !need.blocked);
  return (
    <>
      <SheetBody className="flex flex-col gap-4 p-5">
        {missing
          .filter(({ need }) => need.blocked === "recipe")
          .map(({ line, need }) => (
            <div key={line.id} className="flex flex-col items-start gap-2">
              <p className="m-0 text-sm">
                {t("made.hasRecipe", { name: line.name })}
              </p>
              {mayPlan ? (
                <Button
                  variant="outline"
                  onClick={() => onFindSource(line, Number(need.quantity))}
                >
                  {t("made.planRun", { name: line.name })}
                </Button>
              ) : (
                <p className="m-0 text-sm text-on-secondary">
                  {t("made.planRunByOthers")}
                </p>
              )}
            </div>
          ))}
        {missing
          .filter(({ need }) => need.blocked === "promise")
          .map((item) => (
            <PromisedGoods
              key={item.line.id}
              {...item}
              onFindSource={onFindSource}
            />
          ))}
        {ready.length > 0 ? (
          <div className="flex flex-col gap-2">
            <Quantities
              title={t("made.afterTheRest")}
              rows={ready.map(({ line, need }) => ({
                line,
                quantity: Number(need.quantity),
              }))}
            />
            <p className="m-0 text-sm text-on-secondary">
              {t("made.afterTheRestHint", { action: t("made.action") })}
            </p>
          </div>
        ) : null}
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </>
  );
}

/** A line a run or a delivery is to bring, and the part nobody was asked for. */
function PromisedGoods({
  line,
  need,
  onFindSource,
}: Missing & {
  onFindSource: (line: OrderLine, quantity: number) => void;
}) {
  const { t } = useTranslation("sales");
  const open = (line.promises ?? []).filter(({ status }) => status === "open");
  const awaited = open.reduce((sum, { quantity }) => sum + Number(quantity), 0);
  const rest = Math.round((Number(need.quantity) - awaited) * 1000) / 1000;
  return (
    <div className="flex flex-col items-start gap-2">
      <div>
        <p className="m-0 text-sm">
          {t("made.waitsFor", {
            name: line.name,
            quantity: formatQuantityLocalized(t, need.quantity, line.unit),
          })}
        </p>
        {open.map((promise) => (
          <PromiseText key={promise.id} promise={promise} unit={line.unit} />
        ))}
      </div>
      {rest > 0 ? (
        <Button variant="outline" onClick={() => onFindSource(line, rest)}>
          {t("promise.find", {
            quantity: formatQuantityLocalized(t, rest, line.unit),
          })}
        </Button>
      ) : null}
    </div>
  );
}

function MadeForm({
  order,
  missing,
  onClose,
}: {
  order: Order;
  missing: Missing[];
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const handover = useHandoverOrder();
  const [typed, setTyped] = useState<Record<string, string>>({});
  useFormGuard(Object.keys(typed).length > 0, t("guardName"));
  const dateOf = ({ line, need }: Missing) =>
    typed[line.id] ?? need.expiry_date ?? "";
  const dated = missing.filter(({ need }) => need.needs_expiry);
  const undated = dated.filter((item) => dateOf(item) === "");
  const dateLabel = (line: OrderLine) => t("made.expiry", { name: line.name });

  const save = () => {
    if (undated.length > 0 || handover.isPending) return;
    handover.mutate(
      {
        id: order.id,
        version: order.version,
        made: missing.map((item) => ({
          line_id: item.line.id,
          quantity: item.need.quantity,
          expiry_date: item.need.needs_expiry ? dateOf(item) : null,
        })),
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
        <p className="m-0 text-sm text-on-secondary">{t("made.hint")}</p>
        <Quantities
          title={t("made.comesIn")}
          rows={missing.map(({ line, need }) => ({
            line,
            quantity: Number(need.quantity),
          }))}
        />
        <Quantities
          title={t("made.goesOut")}
          rows={order.lines
            .filter((line) => line.is_stock)
            .map((line) => ({
              line,
              quantity:
                Number(line.quantity) -
                Number(line.quantity_shipped) -
                Number(line.quantity_returned),
            }))
            .filter(({ quantity }) => quantity > 0)}
        />
        {dated.map((item) => (
          <DateInput
            key={item.line.id}
            label={dateLabel(item.line)}
            value={dateOf(item)}
            onChange={(day) =>
              setTyped((current) => ({ ...current, [item.line.id]: day }))
            }
          />
        ))}
      </SheetBody>
      <FormSheetFooter
        isPending={handover.isPending}
        lineCount={0}
        cancelText={t("common.cancel")}
        submitText={t("made.confirm")}
        submitDisabled={undated.length > 0}
        missing={undated.map(({ line }) => dateLabel(line))}
        onCancel={onClose}
        onSubmit={save}
      />
    </form>
  );
}

function Quantities({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ line: OrderLine; quantity: number }>;
}) {
  const { t } = useTranslation("sales");
  return (
    <section>
      <h3 className="m-0 text-sm font-semibold">{title}</h3>
      <ul aria-label={title} className="m-0 mt-1 list-none p-0">
        {rows.map(({ line, quantity }) => (
          <li
            key={line.id}
            className="flex justify-between gap-4 border-b border-border py-2 text-sm last:border-b-0"
          >
            <span className="min-w-0 break-words">{line.name}</span>
            <span className="shrink-0 tabular-nums">
              {formatQuantityLocalized(t, quantity, line.unit)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
