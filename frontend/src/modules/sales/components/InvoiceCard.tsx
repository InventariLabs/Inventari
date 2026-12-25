import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  FormSheetFooter,
  Input,
  LineRow,
  RecordFrame,
  Sheet,
  SheetBody,
  SheetHeader,
  copyTextOrExplain,
  formatDateInZone,
  downloadBlob,
  useFormGuard,
  useRecordOnPhone,
} from "@/module-sdk";

import { salesApi, type InvoiceRecord, type Order } from "../api/sales";
import { useReopenRecord, useReportOutcome } from "../hooks/useSales";
import { useMoney } from "../lib/money";

const STATES = {
  ready: { label: "invoice.state.ready", variant: "info" },
  sent: { label: "invoice.state.sent", variant: "secondary" },
  invoiced: { label: "invoice.state.invoiced", variant: "success" },
  failed: { label: "invoice.state.failed", variant: "danger" },
  settled: { label: "invoice.state.settled", variant: "success" },
} as const;

const fileName = (record: InvoiceRecord, extension: string) =>
  [record.record.order_number, record.record.shipment]
    .filter(Boolean)
    .join("-")
    .replaceAll("/", "-") + `.${extension}`;

/**
 * What an order hands to the invoicing program: one record per shipment, each
 * with where it stands and the ways to take it there.
 */
export function InvoiceCard({
  order,
  canWrite,
}: {
  order: Order;
  canWrite: boolean;
}) {
  const { t } = useTranslation("sales");
  const onPhone = useRecordOnPhone();
  const records = order.invoice_records;
  const open = order.status === "OFFER" || order.status === "AWAITING";
  if (open && records.length === 0) return null;
  const ended = order.status === "CLOSED" || order.status === "CANCELLED";
  const nothing =
    records.length === 0 ? (
      <>
        {order.external_invoice_number ? (
          <p className="m-0 text-sm">
            {t("invoice.number")}:{" "}
            <strong>{order.external_invoice_number}</strong>
          </p>
        ) : null}
        <p className="m-0 text-sm">
          {ended ? t("invoice.nothing") : t("invoice.notYet")}
        </p>
      </>
    ) : null;
  const pdf =
    order.status === "CANCELLED" ? null : (
      <div>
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
    );
  const rows = records.map((record) => (
    <RecordRow key={record.id} record={record} canWrite={canWrite} />
  ));

  if (onPhone) {
    return (
      <RecordFrame title={t("invoice.title")} data-testid="order-invoices">
        <div className="space-y-2 py-3">
          <p className="text-sm text-on-muted">{t("invoice.hint")}</p>
          {nothing}
        </div>
        {rows}
        {pdf ? <div className="py-3">{pdf}</div> : null}
      </RecordFrame>
    );
  }

  return (
    <Card className="p-0">
      <div className="flex flex-col gap-2 p-4">
        <h2 className="m-0 text-base font-semibold">{t("invoice.title")}</h2>
        <p className="m-0 text-sm text-on-muted">{t("invoice.hint")}</p>
        {nothing}
        {pdf}
      </div>
      {records.length > 0 ? (
        <ul className="m-0 list-none p-0">{rows}</ul>
      ) : null}
    </Card>
  );
}

function RecordRow({
  record,
  canWrite,
}: {
  record: InvoiceRecord;
  canWrite: boolean;
}) {
  const { t } = useTranslation("sales");
  const onPhone = useRecordOnPhone();
  const money = useMoney();
  const reopen = useReopenRecord();
  const [copied, setCopied] = useState(false);
  const [dialog, setDialog] = useState<"number" | "reopen" | null>(null);
  const data = record.record;
  const state = STATES[record.state];
  const answered = record.state === "invoiced" || record.state === "settled";
  const title = data.shipment ?? t("invoice.services");
  const number = answered ? (
    <p className="m-0 text-sm">
      {t("invoice.number")}:{" "}
      {record.invoice_url ? (
        <a
          href={record.invoice_url}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-on-primary underline"
        >
          {record.invoice_number}
        </a>
      ) : (
        <strong>{record.invoice_number}</strong>
      )}
    </p>
  ) : null;
  const failure =
    record.state === "failed" ? (
      <p className="m-0 text-sm">
        {record.failure_reason}
        <span className="block text-on-muted">
          {record.retry_may_help
            ? t("invoice.retryMayHelp")
            : t("invoice.needsYou")}
        </span>
      </p>
    ) : null;
  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        onClick={async () =>
          setCopied(
            await copyTextOrExplain(record.text, t("common:copy.failed")),
          )
        }
      >
        {copied ? t("invoice.copied") : t("invoice.copy")}
      </Button>
      <Button
        variant="outline"
        onClick={async () =>
          downloadBlob(
            await salesApi.recordCsv(record.id),
            fileName(record, "csv"),
          )
        }
      >
        {t("invoice.csv")}
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          downloadBlob(
            new Blob([JSON.stringify(data, null, 2)], {
              type: "application/json",
            }),
            fileName(record, "json"),
          )
        }
      >
        {t("invoice.json")}
      </Button>
      {canWrite && !answered ? (
        <Button variant="outline" onClick={() => setDialog("number")}>
          {t("invoice.enterNumber")}
        </Button>
      ) : null}
      {canWrite && record.state !== "ready" ? (
        <Button variant="outline" onClick={() => setDialog("reopen")}>
          {t("invoice.reopen")}
        </Button>
      ) : null}
    </div>
  );
  const dialogs = (
    <>
      {dialog === "number" ? (
        <NumberSheet record={record} onClose={() => setDialog(null)} />
      ) : null}
      <ConfirmDialog
        open={dialog === "reopen"}
        title={t("invoice.reopenTitle")}
        message={t("invoice.reopenHint")}
        confirmLabel={t("invoice.reopen")}
        variant="warning"
        onConfirm={async () => {
          await reopen.mutateAsync(record.id);
          setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      />
    </>
  );

  if (onPhone) {
    return (
      <div>
        <LineRow
          testId="order-invoice"
          name={title}
          detail={
            <span className="flex flex-wrap items-center gap-2">
              {data.shipment_date
                ? formatDateInZone(data.shipment_date, undefined)
                : null}
              <Badge variant={state.variant}>{t(state.label)}</Badge>
            </span>
          }
          amount={money(data.total_gross, data.currency)}
        >
          {actions}
        </LineRow>
        {/* The number and what went wrong are the answer the row is read for,
            and the number may be a link, which a pressed row cannot hold. */}
        <div className="space-y-2 pb-3 empty:hidden">
          {number}
          {failure}
        </div>
        {dialogs}
      </div>
    );
  }

  return (
    <li
      className="flex flex-col gap-2 border-t border-border px-4 py-3"
      aria-label={title}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm">
          <span className="font-semibold">{title}</span>
          <span className="text-on-muted">
            {data.shipment_date
              ? ` · ${formatDateInZone(data.shipment_date, undefined)}`
              : ""}
          </span>
        </span>
        <span className="flex items-center gap-3">
          <Badge variant={state.variant}>{t(state.label)}</Badge>
          <span className="text-sm font-semibold tabular-nums">
            {money(data.total_gross, data.currency)}
          </span>
        </span>
      </div>
      {number}
      {failure}
      {actions}
      {dialogs}
    </li>
  );
}

/** The number a person types after making the invoice by hand. */
function NumberSheet({
  record,
  onClose,
}: {
  record: InvoiceRecord;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const report = useReportOutcome();
  const [number, setNumber] = useState("");
  const value = number.trim();
  useFormGuard(value !== "", t("guardName"));
  const title = t("invoice.enterNumber");
  const save = () => {
    if (!value) return;
    report.mutate(
      {
        recordId: record.id,
        body: {
          outcome: "settled",
          invoice_number: value,
          retry_may_help: false,
        },
      },
      { onSuccess: onClose },
    );
  };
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
            label={t("invoice.number")}
            description={t("invoice.numberHint")}
            maxLength={100}
            value={number}
            onChange={(event) => setNumber(event.target.value)}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={report.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          submitDisabled={!value}
          onCancel={onClose}
          onSubmit={save}
        />
      </form>
    </Sheet>
  );
}
