import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  FormSheetFooter,
  formatQuantityLocalized,
  Input,
  NativeSelect,
  Sheet,
  SheetBody,
  SheetHeader,
  Textarea,
  unitLabel,
  useFormGuard,
  typedDecimal,
  typedNumberError,
} from "@/module-sdk";

import type { Order, OrderLine, ReturnReason } from "../api/sales";
import { useReturnGoods } from "../hooks/useSales";

const REASON_KEYS = {
  DAMAGED: "return.reason.DAMAGED",
  WRONG_ITEM: "return.reason.WRONG_ITEM",
  QUALITY: "return.reason.QUALITY",
  NOT_NEEDED: "return.reason.NOT_NEEDED",
  OTHER: "return.reason.OTHER",
} as const satisfies Record<ReturnReason, string>;
const REASONS = Object.keys(REASON_KEYS) as ReturnReason[];

/** Whether anything of a line is with the customer. */
export function canComeBack(line: OrderLine): boolean {
  return line.is_stock && Number(line.quantity_shipped) > 0;
}

/** What a customer sends back of an order, and why. */
export function ReturnSheet({
  order,
  onClose,
}: {
  order: Order;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const send = useReturnGoods();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<ReturnReason | "">("");
  const [notes, setNotes] = useState("");
  const lines = order.lines.filter(canComeBack);
  const typed = lines
    .map((line) => ({
      line,
      quantity: typedDecimal(quantities[line.id] ?? ""),
    }))
    .filter(({ quantity }) => quantity !== "");
  const over = (line: OrderLine, quantity: string) =>
    Number(quantity) > Number(line.quantity_shipped);
  useFormGuard(
    typed.length > 0 || reason !== "" || notes !== "",
    t("guardName"),
  );
  const valid =
    typed.length > 0 &&
    typed.every(
      ({ line, quantity }) => Number(quantity) > 0 && !over(line, quantity),
    ) &&
    reason !== "" &&
    (reason !== "OTHER" || notes.trim() !== "");

  const missing = [
    typed.length === 0 && t("return.missingQuantity"),
    reason === "" && t("return.reasonLabel"),
    reason === "OTHER" && notes.trim() === "" && t("return.notes"),
  ].filter((field) => typeof field === "string");

  const save = () => {
    if (!valid) return;
    send.mutate(
      {
        id: order.id,
        data: {
          version: order.version,
          reason_code: reason,
          notes: notes.trim() || null,
          lines: typed.map(({ line, quantity }) => ({
            line_id: line.id,
            quantity,
          })),
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={t("return.title")}>
      <SheetHeader title={t("return.title")} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-5">
          <p className="m-0 text-sm text-on-secondary">{t("return.hint")}</p>
          {lines.map((line) => (
            <Input
              key={line.id}
              label={t("return.quantityOf", { name: line.name })}
              description={t("return.shipped", {
                shipped: formatQuantityLocalized(
                  t,
                  line.quantity_shipped,
                  line.unit,
                ),
              })}
              inputMode="decimal"
              suffix={unitLabel(t, line.unit) || undefined}
              value={quantities[line.id] ?? ""}
              error={
                over(line, typedDecimal(quantities[line.id] ?? ""))
                  ? t("return.over")
                  : typedNumberError(quantities[line.id] ?? "")
              }
              onChange={(event) =>
                setQuantities((current) => ({
                  ...current,
                  [line.id]: event.target.value,
                }))
              }
            />
          ))}
          <NativeSelect
            label={t("return.reasonLabel")}
            aria-required
            value={reason}
            onChange={(event) =>
              setReason(event.target.value as ReturnReason | "")
            }
          >
            <option value="">{t("return.chooseReason")}</option>
            {REASONS.map((code) => (
              <option key={code} value={code}>
                {t(REASON_KEYS[code])}
              </option>
            ))}
          </NativeSelect>
          <Textarea
            label={t("return.notes")}
            aria-required={reason === "OTHER" || undefined}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={send.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("return.save")}
          submitDisabled={!valid}
          missing={missing}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}
