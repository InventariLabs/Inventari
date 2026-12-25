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

type Missing = { line: OrderLine; need: NonNullable<OrderLine["to_make"]> };

function missingOf(order: Order): Missing[] {
  return order.lines.flatMap((line) =>
    line.to_make ? [{ line, need: line.to_make }] : [],
  );
}

/**
 * Finishing an order whose goods were made for it: what is about to be
 * recorded as received and what goes out, or, for a product with a recipe, the
 * way to the run that makes it.
 */
export function MadeSheet({
  order,
  onPlanRun,
  onClose,
}: {
  order: Order;
  onPlanRun: (line: OrderLine, quantity: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const missing = missingOf(order);
  const withRecipe = missing.filter(({ need }) => need.blocked === "recipe");
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={t("made.action")}>
      <SheetHeader title={t("made.action")} onClose={onClose} />
      {withRecipe.length > 0 ? (
        <RecipeRoad
          missing={withRecipe}
          onPlanRun={onPlanRun}
          onClose={onClose}
        />
      ) : (
        <MadeForm order={order} missing={missing} onClose={onClose} />
      )}
    </Sheet>
  );
}

function RecipeRoad({
  missing,
  onPlanRun,
  onClose,
}: {
  missing: Missing[];
  onPlanRun: (line: OrderLine, quantity: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const mayPlan = useHasPermission("maker:write");
  return (
    <>
      <SheetBody className="flex flex-col gap-4 p-5">
        {missing.map(({ line, need }) => (
          <div key={line.id} className="flex flex-col items-start gap-2">
            <p className="m-0 text-sm">
              {t("made.hasRecipe", { name: line.name })}
            </p>
            {mayPlan ? (
              <Button
                variant="outline"
                onClick={() => onPlanRun(line, Number(need.quantity))}
              >
                {t("made.planRun", { name: line.name })}
              </Button>
            ) : null}
          </div>
        ))}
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
