import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  currencySymbol,
  DateInput,
  decimalForInput,
  moneyForInput,
  formatQuantityLocalized,
  unitLabel,
  useOrganizationCurrency,
  FormSheetFooter,
  formatDateInZone,
  Input,
  NativeSelect,
  Sheet,
  SheetBody,
  SheetHeader,
  Textarea,
  useFormGuard,
  typedDecimal,
  typedNumberError,
} from "@/module-sdk";

import type { Order, OrderLine } from "../api/sales";
import { useOrderRefusal } from "../hooks/useOrderRefusal";
import {
  useAddLine,
  useAddPayment,
  useConfirmOrder,
  useEndOrder,
  useUpdateLine,
  useUpdateOrder,
} from "../hooks/useSales";
import { usePricedLines } from "../hooks/usePricedLines";
import {
  emptyLine,
  needsRunDay,
  lineNumberError,
  payloadOf,
  type LineDraft,
} from "../lib/lines";
import {
  FULFILLMENTS,
  fulfillmentOf,
  type Fulfillment,
} from "../lib/fulfillments";
import { useMoney } from "../lib/money";
import { termsDaysOf } from "../lib/terms";
import { OrderLinesEditor } from "./OrderLinesEditor";
import { UrgentField } from "./Urgent";

type Done = () => void;

const END_KEYS = {
  cancel: {
    title: "end.cancelTitle",
    hint: "end.cancelHint",
    submit: "end.cancelSubmit",
    back: "end.cancelBack",
    danger: true,
  },
  close: {
    title: "end.closeTitle",
    hint: "end.closeHint",
    submit: "end.closeSubmit",
    back: "common.cancel",
    danger: false,
  },
  refuse: {
    title: "end.refuseTitle",
    hint: "end.refuseHint",
    submit: "end.refuseSubmit",
    back: "common.cancel",
    danger: true,
  },
} as const;

/** The sign beside a money field: the order's currency, or the organization's. */
function useCurrencySymbol(order: Order): string {
  const { i18n } = useTranslation("sales");
  const organizationCurrency = useOrganizationCurrency();
  return currencySymbol(order.currency || organizationCurrency, i18n.language);
}

/** A payment, or a refund as a negative amount. */
export function PaymentSheet({
  order,
  onClose,
}: {
  order: Order;
  onClose: Done;
}) {
  const { t } = useTranslation("sales");
  const currency = useCurrencySymbol(order);
  const add = useAddPayment();
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [note, setNote] = useState("");
  const value = typedDecimal(amount);
  useFormGuard(Boolean(amount || paidOn || note), t("guardName"));
  const valid =
    value !== "" && Number(value) !== 0 && Number.isFinite(Number(value));
  const save = () => {
    if (!valid) return;
    add.mutate(
      {
        id: order.id,
        data: {
          amount: value,
          paid_on: paidOn || undefined,
          note: note.trim() || undefined,
        },
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="md"
      aria-label={t("payment.sheetTitle")}
    >
      <SheetHeader title={t("payment.sheetTitle")} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-5">
          <Input
            label={t("payment.amount")}
            description={t("payment.amountHint")}
            inputMode="decimal"
            suffix={currency}
            value={amount}
            error={typedNumberError(amount)}
            onChange={(event) => setAmount(event.target.value)}
          />
          <DateInput
            label={t("payment.paidOn")}
            value={paidOn}
            onChange={setPaidOn}
          />
          <Textarea
            label={t("payment.note")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={add.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("payment.save")}
          submitDisabled={!valid}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}

/** Why an order is cancelled, closed or refused, kept with the order. */
export function EndSheet({
  order,
  action,
  onClose,
}: {
  order: Order;
  action: "cancel" | "close" | "refuse";
  onClose: Done;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const end = useEndOrder();
  const [reason, setReason] = useState("");
  useFormGuard(reason.trim() !== "", t("guardName"));
  const needReason = action === "refuse";
  const keys = END_KEYS[action];
  const title = t(keys.title);
  const hint = t(keys.hint);
  const submitText = t(keys.submit);
  const save = () =>
    end.mutate(
      {
        id: order.id,
        action,
        version: order.version,
        reason: reason.trim() || undefined,
      },
      { onSuccess: onClose },
    );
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
          <p className="m-0 text-sm text-on-secondary">{hint}</p>
          {Number(order.money.paid) > 0 ? (
            <p className="m-0 text-sm text-on-secondary">
              {t("end.paidHint", {
                paid: money(order.money.paid, order.currency),
              })}
            </p>
          ) : null}
          <Textarea
            label={t("end.reason")}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={end.isPending}
          lineCount={0}
          cancelText={t(keys.back)}
          submitText={submitText}
          submitVariant={keys.danger ? "danger" : undefined}
          submitDisabled={needReason && !reason.trim()}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}

/** An expired offer is confirmed only with a new valid-until date. */
export function ConfirmSheet({
  order,
  onClose,
}: {
  order: Order;
  onClose: Done;
}) {
  const { t } = useTranslation("sales");
  const confirm = useConfirmOrder();
  const { handleRefusal, refusalSheet } = useOrderRefusal(order.partner_id);
  const [validUntil, setValidUntil] = useState("");
  useFormGuard(validUntil !== "", t("guardName"));
  const save = () => {
    if (!validUntil) return;
    const vars = { id: order.id, version: order.version, validUntil };
    confirm.mutate(vars, {
      onSuccess: onClose,
      onError: (error) =>
        handleRefusal(error, () =>
          confirm.mutate(vars, { onSuccess: onClose }),
        ),
    });
  };
  return (
    <>
      <Sheet
        open
        onClose={onClose}
        maxWidth="md"
        aria-label={t("confirmSheet.title")}
      >
        <SheetHeader title={t("confirmSheet.title")} onClose={onClose} />
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <SheetBody className="flex flex-col gap-4 p-5">
            <p className="m-0 text-sm text-on-secondary">
              {t("confirmSheet.expiredHint", {
                date: formatDateInZone(order.valid_until, undefined),
              })}
            </p>
            <DateInput
              label={t("new.validUntil")}
              value={validUntil}
              onChange={setValidUntil}
            />
          </SheetBody>
          <FormSheetFooter
            isPending={confirm.isPending}
            lineCount={0}
            cancelText={t("common.cancel")}
            submitText={t("detail.confirm")}
            submitDisabled={!validUntil}
            onCancel={onClose}
            onSubmit={save}
          />
        </form>
      </Sheet>
      {refusalSheet}
    </>
  );
}

/** Quantity, discount and net price of one line; only what is changed is sent. */
export function LineSheet({
  order,
  line,
  onClose,
}: {
  order: Order;
  line: OrderLine;
  onClose: Done;
}) {
  const { t } = useTranslation("sales");
  const currency = useCurrencySymbol(order);
  const unit = unitLabel(t, line.unit) || undefined;
  const update = useUpdateLine();
  // Goods that went out and came back still went out at this price.
  const shipped =
    Number(line.quantity_shipped) + Number(line.quantity_returned) > 0;
  const initialQuantity = decimalForInput(line.quantity);
  const initialDiscount = decimalForInput(line.discount_percent);
  const storedPrice =
    line.list_price === null ? "" : moneyForInput(line.list_price);
  const [quantity, setQuantity] = useState(initialQuantity);
  const [discount, setDiscount] = useState(initialDiscount);
  const [price, setPrice] = useState(storedPrice);
  const [note, setNote] = useState(line.note ?? "");
  useFormGuard(
    quantity !== initialQuantity ||
      discount !== initialDiscount ||
      price !== storedPrice ||
      note !== (line.note ?? ""),
    t("guardName"),
  );
  // What went out keeps its price and discount, so those boxes are not read.
  const unreadable = (shipped ? [quantity] : [quantity, price, discount]).some(
    typedNumberError,
  );
  const save = () => {
    if (unreadable) return;
    const data: Parameters<typeof update.mutate>[0]["data"] = {
      version: order.version,
    };
    const typed = typedDecimal(quantity);
    if (typed && Number(typed) !== Number(line.quantity)) data.quantity = typed;
    if (!shipped) {
      const off = typedDecimal(discount) || "0";
      if (Number(off) !== Number(line.discount_percent)) {
        data.discount_percent = off;
      }
      if (price !== storedPrice && price.trim() !== "") {
        data.unit_price = typedDecimal(price);
      }
    }
    if (note !== (line.note ?? "")) data.note = note;
    update.mutate(
      { id: order.id, lineId: line.id, data },
      { onSuccess: onClose },
    );
  };
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={line.name}>
      <SheetHeader title={line.name} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-5">
          {shipped ? (
            <p className="m-0 text-sm text-on-secondary">
              {t("lineSheet.shippedHint", {
                shipped: formatQuantityLocalized(
                  t,
                  line.quantity_shipped,
                  line.unit,
                ),
              })}
            </p>
          ) : null}
          <Input
            label={t("lines.quantity")}
            inputMode="decimal"
            suffix={unit}
            value={quantity}
            error={typedNumberError(quantity)}
            onChange={(event) => setQuantity(event.target.value)}
          />
          <Input
            label={t("lineSheet.priceBeforeDiscount")}
            description={t("lineSheet.priceHint")}
            inputMode="decimal"
            suffix={currency}
            disabled={shipped}
            value={price}
            error={shipped ? undefined : typedNumberError(price)}
            onChange={(event) => setPrice(event.target.value)}
          />
          <Input
            label={t("lines.discount")}
            inputMode="decimal"
            disabled={shipped}
            value={discount}
            error={shipped ? undefined : typedNumberError(discount)}
            onChange={(event) => setDiscount(event.target.value)}
          />
          <Textarea
            label={t("lineSheet.note")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={update.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          submitDisabled={unreadable}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}

/** More lines on an order that is not shipped in full. */
export function AddLinesSheet({
  order,
  onClose,
}: {
  order: Order;
  onClose: Done;
}) {
  const { t } = useTranslation("sales");
  const add = useAddLine();
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const priced = usePricedLines(
    lines,
    order.partner_id ?? "",
    order.currency || undefined,
  );
  const payloads = priced.lines
    .map((line) => payloadOf(line, order.currency || undefined))
    .filter((line) => line !== null);
  useFormGuard(
    lines.length > 1 ||
      lines.some(
        (line) =>
          line.product !== null ||
          line.name.trim() !== "" ||
          line.unitPrice.trim() !== "" ||
          line.discount.trim() !== "" ||
          line.quantity !== "1",
      ),
    t("guardName"),
  );

  // One line at a time, each on the version the last one left; a refusal is toasted by
  // the mutation and stops the rest.
  const blocked =
    payloads.length === 0 ||
    needsRunDay(lines) ||
    priced.lines.some((line) =>
      lineNumberError(line, order.currency || undefined),
    );
  const save = () => {
    if (blocked) return;
    const queue = [...payloads];
    const next = (version: number) => {
      const line = queue.shift();
      if (!line) {
        onClose();
        return;
      }
      add.mutate(
        { id: order.id, line, version },
        { onSuccess: (saved) => next(saved.version) },
      );
    };
    next(order.version);
  };

  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="2xl"
      aria-label={t("detail.addLines")}
    >
      <SheetHeader title={t("detail.addLines")} onClose={onClose} />
      <SheetBody className="p-5">
        <OrderLinesEditor
          lines={lines}
          partnerId={order.partner_id ?? ""}
          currency={order.currency || undefined}
          onChange={setLines}
          supply={
            order.status === "CONFIRMED"
              ? {
                  dispatchLocationId: order.dispatch_location_id,
                  wantedOn: order.promised_date ?? undefined,
                }
              : undefined
          }
        />
      </SheetBody>
      <FormSheetFooter
        isPending={add.isPending}
        lineCount={0}
        cancelText={t("common.cancel")}
        submitText={t("detail.addLines")}
        submitDisabled={blocked}
        onCancel={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      />
    </Sheet>
  );
}

/** Whether the header sheet has anything to save compared with the order. */
function headerChanged(
  order: Order,
  fields: {
    urgent: boolean;
    fulfillment: Fulfillment;
    promised: string;
    reference: string;
    address: string;
    terms: string;
    validUntil: string;
    note: string;
    invoice: string;
  },
): boolean {
  const storedTerms =
    order.payment_terms_days == null ? "" : String(order.payment_terms_days);
  return (
    fields.urgent !== order.urgent ||
    fields.fulfillment !== fulfillmentOf(order.fulfillment) ||
    fields.promised !== (order.promised_date ?? "") ||
    fields.reference !== (order.customer_reference ?? "") ||
    fields.address !== (order.delivery_address ?? "") ||
    fields.terms !== storedTerms ||
    fields.validUntil !== (order.valid_until ?? "") ||
    fields.note !== (order.note ?? "") ||
    fields.invoice !== (order.external_invoice_number ?? "")
  );
}

/** The header fields that may change on an order that is not ended. */
export function HeaderSheet({
  order,
  onClose,
}: {
  order: Order;
  onClose: Done;
}) {
  const { t } = useTranslation("sales");
  const update = useUpdateOrder();
  const [promised, setPromised] = useState(order.promised_date ?? "");
  const [fulfillment, setFulfillment] = useState<Fulfillment>(
    fulfillmentOf(order.fulfillment),
  );
  const [reference, setReference] = useState(order.customer_reference ?? "");
  const [address, setAddress] = useState(order.delivery_address ?? "");
  const [terms, setTerms] = useState(
    order.payment_terms_days == null ? "" : String(order.payment_terms_days),
  );
  const [validUntil, setValidUntil] = useState(order.valid_until ?? "");
  const [note, setNote] = useState(order.note ?? "");
  const [invoice, setInvoice] = useState(order.external_invoice_number ?? "");
  const [urgent, setUrgent] = useState(order.urgent);
  const days = termsDaysOf(terms);
  useFormGuard(
    headerChanged(order, {
      urgent,
      fulfillment,
      promised,
      reference,
      address,
      terms,
      validUntil,
      note,
      invoice,
    }),
    t("guardName"),
  );
  const save = () => {
    if (!days.valid) return;
    const data: Parameters<typeof update.mutate>[0]["data"] = {
      version: order.version,
    };
    if (urgent !== order.urgent) data.urgent = urgent;
    if (fulfillment !== fulfillmentOf(order.fulfillment)) {
      data.fulfillment = fulfillment;
    }
    if (promised !== (order.promised_date ?? "")) {
      data.promised_date = promised || null;
    }
    if (reference !== (order.customer_reference ?? "")) {
      data.customer_reference = reference || null;
    }
    if (address !== (order.delivery_address ?? "")) {
      data.delivery_address = address || null;
    }
    if (
      terms !==
      (order.payment_terms_days == null ? "" : String(order.payment_terms_days))
    ) {
      data.payment_terms_days = days.value;
    }
    if (order.status === "OFFER" && validUntil !== (order.valid_until ?? "")) {
      data.valid_until = validUntil || null;
    }
    if (note !== (order.note ?? "")) data.note = note || null;
    if (invoice !== (order.external_invoice_number ?? "")) {
      data.external_invoice_number = invoice.trim() || null;
    }
    update.mutate({ id: order.id, data }, { onSuccess: onClose });
  };
  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="lg"
      aria-label={t("detail.editHeader")}
    >
      <SheetHeader title={t("detail.editHeader")} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-5">
          <DateInput
            label={t("new.promised")}
            value={promised}
            onChange={setPromised}
          />
          <NativeSelect
            label={t("new.fulfillment")}
            value={fulfillment}
            onChange={(event) =>
              setFulfillment(event.target.value as Fulfillment)
            }
          >
            {FULFILLMENTS.map((value) => (
              <option key={value} value={value}>
                {value === "pickup"
                  ? t("new.fulfillments.pickup")
                  : t("new.fulfillments.delivery")}
              </option>
            ))}
          </NativeSelect>
          {order.status === "OFFER" ? (
            <DateInput
              label={t("new.validUntil")}
              value={validUntil}
              onChange={setValidUntil}
            />
          ) : null}
          <Input
            label={t("new.reference")}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
          <Input
            label={t("new.terms")}
            inputMode="numeric"
            value={terms}
            error={days.valid ? undefined : t("new.termsRange")}
            onChange={(event) => setTerms(event.target.value)}
          />
          <UrgentField checked={urgent} onChange={setUrgent} />
          <Textarea
            label={t("new.address")}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
          <Textarea
            label={t("new.note")}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          {order.invoice_records.length === 0 ? (
            <Input
              label={t("invoice.number")}
              value={invoice}
              onChange={(event) => setInvoice(event.target.value)}
            />
          ) : null}
        </SheetBody>
        <FormSheetFooter
          isPending={update.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          submitDisabled={!days.valid}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}
