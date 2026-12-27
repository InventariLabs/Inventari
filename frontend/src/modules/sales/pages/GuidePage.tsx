import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  Card,
  ReadOnlyNotice,
  buttonVariants,
  useModulePageHeader,
} from "@/module-sdk";

const STEPS = [
  {
    id: "prices",
    title: "guide.steps.prices.title",
    body: "guide.steps.prices.body",
  },
  {
    id: "offer",
    title: "guide.steps.offer.title",
    body: "guide.steps.offer.body",
  },
  {
    id: "confirm",
    title: "guide.steps.confirm.title",
    body: "guide.steps.confirm.body",
  },
  {
    id: "ship",
    title: "guide.steps.ship.title",
    body: "guide.steps.ship.body",
  },
  { id: "pay", title: "guide.steps.pay.title", body: "guide.steps.pay.body" },
  {
    id: "returns",
    title: "guide.steps.returns.title",
    body: "guide.steps.returns.body",
  },
  {
    id: "standing",
    title: "guide.steps.standing.title",
    body: "guide.steps.standing.body",
  },
  {
    id: "invoice",
    title: "guide.steps.invoice.title",
    body: "guide.steps.invoice.body",
  },
  {
    id: "consignment",
    title: "guide.steps.consignment.title",
    body: "guide.steps.consignment.body",
  },
  {
    id: "report",
    title: "guide.steps.report.title",
    body: "guide.steps.report.body",
  },
] as const;
const RULES = [
  { id: "net", key: "guide.rules.net" },
  { id: "waits", key: "guide.rules.waits" },
  { id: "promise", key: "guide.rules.promise" },
  { id: "urgent", key: "guide.rules.urgent" },
  { id: "shipped", key: "guide.rules.shipped" },
  { id: "shelfLife", key: "guide.rules.shelfLife" },
  { id: "approval", key: "guide.rules.approval" },
  { id: "import", key: "guide.rules.import" },
  { id: "message", key: "guide.rules.message" },
  { id: "link", key: "guide.rules.link" },
  { id: "cost", key: "guide.rules.cost" },
] as const;
// What is typed into n8n is the same in every language; only what each step
// does is translated.
const FLOW = [
  {
    id: "event",
    labelKey: "guide.automation.steps.event",
    sample: "Webhook: POST · event sales.invoice_ready",
  },
  {
    id: "read",
    labelKey: "guide.automation.steps.read",
    sample:
      "GET /api/v1/sales/invoice-records/{{ $json.body.data.record_id }}\nX-API-Key: <key>",
  },
  {
    id: "create",
    labelKey: "guide.automation.steps.create",
    sample:
      "record.customer.name, record.customer.tax_id\nrecord.lines[].name, quantity, unit_price_net, tax_rate_percent\nrecord.currency, record.payment_terms_days",
  },
  {
    id: "report",
    labelKey: "guide.automation.steps.report",
    sample:
      'POST /api/v1/sales/invoice-records/{id}/outcome\n{"outcome": "invoiced", "invoice_number": "FV/2026/17", "invoice_url": "https://…", "invoice_id": "…"}',
  },
  {
    id: "failure",
    labelKey: "guide.automation.steps.failure",
    sample: '{"outcome": "failed", "reason": "…", "retry_may_help": false}',
  },
] as const;
const COLUMNS = [
  { id: "customer", key: "guide.csvColumns.customer" },
  { id: "sku", key: "guide.csvColumns.sku" },
  { id: "barcode", key: "guide.csvColumns.barcode" },
  { id: "quantity", key: "guide.csvColumns.quantity" },
  { id: "unit_price", key: "guide.csvColumns.unit_price" },
  { id: "discount_percent", key: "guide.csvColumns.discount_percent" },
  {
    id: "customer_order_number",
    key: "guide.csvColumns.customer_order_number",
  },
  { id: "promised_date", key: "guide.csvColumns.promised_date" },
] as const;

export default function GuidePage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({ title: t("title") });
  }, [setHeader, t]);

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      <ReadOnlyNotice module="sales" />
      <Card className="px-4 py-4">
        <h2 className="m-0 text-base md:text-xl font-semibold">
          {t("guide.heading")}
        </h2>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.intro")}
        </p>
      </Card>
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {STEPS.map((step, index) => (
          <li key={step.id}>
            <Card className="flex gap-3 px-4 py-4">
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-primary-50 text-sm font-semibold text-on">
                {index + 1}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <h2 className="m-0 text-sm md:text-base font-semibold">
                  {t(step.title)}
                </h2>
                <p className="m-0 text-sm text-on-secondary">{t(step.body)}</p>
              </div>
            </Card>
          </li>
        ))}
      </ol>
      <Card className="px-4 py-4">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("guide.rulesTitle")}
        </h2>
        <ul className="mb-0 mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-on-secondary">
          {RULES.map((rule) => (
            <li key={rule.id}>{t(rule.key)}</li>
          ))}
        </ul>
      </Card>
      <Card className="px-4 py-4">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("guide.csvTitle")}
        </h2>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.csvIntro")}
        </p>
        <ul className="mb-0 mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-on-secondary">
          {COLUMNS.map((column) => (
            <li key={column.id}>
              <code>{column.id}</code> — {t(column.key)}
            </li>
          ))}
        </ul>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.invoiceCsv")}
        </p>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.reportCsv")}
        </p>
      </Card>
      <Card className="px-4 py-4">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("guide.automation.title")}
        </h2>
        <p className="mb-0 mt-2 text-sm text-on-secondary">
          {t("guide.automation.intro")}
        </p>
        <ol className="mb-0 mt-3 flex list-decimal flex-col gap-3 pl-5 text-sm text-on-secondary">
          {FLOW.map((step) => (
            <li key={step.id}>
              {t(step.labelKey)}
              <pre className="mb-0 mt-1 whitespace-pre-wrap rounded-lg bg-surface-raised p-2 text-xs text-on [overflow-wrap:anywhere]">
                <code>{step.sample}</code>
              </pre>
            </li>
          ))}
        </ol>
        <p className="mb-0 mt-3 text-sm text-on-secondary">
          {t("guide.automation.poll")}
        </p>
      </Card>
      <div>
        <Link to="/sales" className={buttonVariants({ variant: "primary" })}>
          {t("guide.open")}
        </Link>
      </div>
    </div>
  );
}
