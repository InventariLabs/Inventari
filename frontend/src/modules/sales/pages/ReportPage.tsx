import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";

import {
  Badge,
  Card,
  EmptyState,
  NativeSelect,
  PHONE_QUERY,
  PageActions,
  QueryResult,
  StatStrip,
  Table,
  Th,
  formatQuantityLocale,
  formatQuantityLocalized,
  useMediaQuery,
  useModulePageHeader,
} from "@/module-sdk";

import {
  salesApi,
  type ReportCustomer,
  type ReportProduct,
  type SalesReport,
} from "../api/sales";
import { useDownloadCsv, useReport } from "../hooks/useSales";
import { useMoney } from "../lib/money";
import { LAST_TWELVE, periodOf, recentMonths } from "../lib/periods";

const percent = (value: string) => `${formatQuantityLocale(value, 1)}%`;

export default function ReportPage() {
  const { t, i18n } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const [today] = useState(() => new Date());
  const months = useMemo(() => recentMonths(today), [today]);
  const [choice, setChoice] = useState(months[0].value);
  const period = useMemo(() => periodOf(choice, today), [choice, today]);
  const report = useReport(period);
  const { mutate: downloadCsv } = useDownloadCsv(
    `sales-${period.date_from}-${period.date_to}.csv`,
  );

  // A phone's header is one row, so the period stands above the figures there.
  const isPhone = useMediaQuery(PHONE_QUERY);
  const periodSelect = useMemo(() => {
    const monthName = new Intl.DateTimeFormat(i18n.language, {
      month: "long",
      year: "numeric",
    });
    return (
      <NativeSelect
        aria-label={t("report.period")}
        wrapperClassName="w-48 max-md:w-full"
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
      >
        {months.map((month) => (
          <option key={month.value} value={month.value}>
            {monthName.format(month.first)}
          </option>
        ))}
        <option value={LAST_TWELVE}>{t("report.lastTwelve")}</option>
      </NativeSelect>
    );
  }, [t, i18n.language, choice, months]);

  useEffect(() => {
    const download = (
      <PageActions
        size="default"
        actions={[
          {
            id: "csv",
            label: t("report.csv"),
            icon: <Download size={16} aria-hidden="true" />,
            variant: "outline",
            onSelect: () => downloadCsv(() => salesApi.reportCsv(period)),
          },
        ]}
      />
    );
    setHeader({
      title: t("report.title"),
      subtitle: t("report.subtitle"),
      actions: isPhone ? (
        download
      ) : (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {periodSelect}
          {download}
        </div>
      ),
    });
  }, [setHeader, t, isPhone, periodSelect, period, downloadCsv]);

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      {/* The page header drops its subtitle on a phone. */}
      <p className="m-0 text-sm text-on-muted sm:hidden">
        {t("report.subtitle")}
      </p>
      {isPhone ? <div className="print:hidden">{periodSelect}</div> : null}
      <QueryResult query={report}>
        {(data) => <Report data={data} />}
      </QueryResult>
    </div>
  );
}

function Report({ data }: { data: SalesReport }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const { totals } = data;
  const inSales = [
    Number(totals.without_cost) !== 0
      ? t("report.ofWithoutCost", { amount: money(totals.without_cost) })
      : null,
    Number(totals.services) !== 0
      ? t("report.ofServices", { amount: money(totals.services) })
      : null,
  ].filter(Boolean);
  return (
    <>
      <StatStrip
        items={[
          {
            key: "sales",
            label: t("report.sales"),
            value: money(totals.sales),
            note: inSales.length
              ? inSales.map((line) => <span key={line}>{line}</span>)
              : undefined,
          },
          {
            key: "cost",
            label: t("report.costOfGoods"),
            value: money(totals.cost),
            note: t("report.costNote"),
          },
          {
            key: "margin",
            label: t("report.margin"),
            value: totals.margin_percent
              ? `${money(totals.margin)} (${percent(totals.margin_percent)})`
              : money(totals.margin),
            note: t("report.marginNote"),
          },
          {
            key: "owed",
            label: t("report.owedNow"),
            value: money(totals.owed_now),
            note: t("report.customers", { count: totals.owing_customers }),
          },
        ]}
      />
      {data.products.length === 0 ? (
        <EmptyState
          title={t("report.empty")}
          description={t("report.emptyHint")}
        />
      ) : (
        <div className="grid items-start gap-3.5 md:gap-5 xl:grid-cols-5">
          <ProductTable rows={data.products} />
          <CustomerTable rows={data.customers} />
        </div>
      )}
    </>
  );
}

function ProductTable({ rows }: { rows: ReportProduct[] }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  /** "70 szt."; a service, which has no unit, reads "1 ×". */
  const quantityOf = (row: ReportProduct) =>
    row.unit
      ? formatQuantityLocalized(t, row.quantity, row.unit)
      : `${formatQuantityLocale(row.quantity)} ×`;
  return (
    <Card className="min-w-0 p-0 xl:col-span-3">
      <h2 className="m-0 px-4 py-3 text-sm md:text-base font-semibold">
        {t("report.byProduct")}
      </h2>
      <div className="overflow-x-auto">
        <Table caption={t("report.byProduct")}>
          <thead>
            <tr>
              <Th>{t("lines.product")}</Th>
              <Th className="hidden text-right md:table-cell">
                {t("lines.quantity")}
              </Th>
              <Th className="text-right">{t("report.sales")}</Th>
              <Th className="hidden text-right md:table-cell">
                {t("report.cost")}
              </Th>
              <Th className="text-right">{t("report.margin")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={`${row.product_template_id ?? "service"}:${row.name}`}
                className="border-b border-border last:border-b-0"
              >
                <td className="px-4 py-2">
                  {row.name}
                  {/* On a phone the quantity's column is under the name. */}
                  <span className="block text-xs text-on-muted md:hidden">
                    {quantityOf(row)}
                  </span>
                </td>
                <td className="hidden whitespace-nowrap px-4 py-2 text-right tabular-nums text-on-secondary md:table-cell">
                  {quantityOf(row)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {money(row.sales)}
                  {row.margin !== null &&
                  Number(row.sales_without_cost) !== 0 ? (
                    <span className="block text-xs text-on-muted">
                      {t("report.ofWithoutCost", {
                        amount: money(row.sales_without_cost),
                      })}
                    </span>
                  ) : null}
                </td>
                <td className="hidden px-4 py-2 text-right tabular-nums text-on-secondary md:table-cell">
                  {money(row.cost)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  <Margin
                    value={row.margin_percent}
                    service={row.is_service}
                    unknown={Number(row.sales_without_cost) > 0}
                    bar
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}

function Margin({
  value,
  service,
  unknown,
  bar,
}: {
  value: string | null;
  service?: boolean;
  unknown?: boolean;
  bar?: boolean;
}) {
  const { t } = useTranslation("sales");
  if (service) {
    return <span className="text-on-muted">{t("report.service")}</span>;
  }
  if (value === null) {
    return unknown ? (
      <Badge variant="secondary">{t("report.noCost")}</Badge>
    ) : (
      <span className="text-on-muted">—</span>
    );
  }
  const width = Math.min(Math.max(Number(value), 0), 100);
  return (
    <span className="inline-flex items-center justify-end gap-2">
      {percent(value)}
      {bar ? (
        <span
          aria-hidden="true"
          className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-surface-raised sm:block"
        >
          <span
            className="block h-full bg-primary-500"
            style={{ width: `${width}%` }}
          />
        </span>
      ) : null}
    </span>
  );
}

function CustomerTable({ rows }: { rows: ReportCustomer[] }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  return (
    <Card className="min-w-0 p-0 xl:col-span-2">
      <h2 className="m-0 px-4 py-3 text-sm md:text-base font-semibold">
        {t("report.byCustomer")}
      </h2>
      <div className="overflow-x-auto">
        <Table caption={t("report.byCustomer")}>
          <thead>
            <tr>
              <Th>{t("report.customer")}</Th>
              <Th className="text-right">{t("report.sales")}</Th>
              <Th className="text-right">{t("report.margin")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.partner_id ?? "none"}
                className="border-b border-border last:border-b-0"
              >
                <td className="px-4 py-2">
                  {row.name ?? "—"}
                  <span className="block text-xs text-on-muted">
                    {t("report.orders", { count: row.orders })}
                  </span>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {money(row.sales)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  <Margin
                    value={row.margin_percent}
                    service={
                      Number(row.services) !== 0 &&
                      Number(row.services) === Number(row.sales)
                    }
                    unknown={Number(row.sales_without_cost) > 0}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="m-0 border-t border-border px-4 py-3 text-xs text-on-muted">
        {t("report.footnote")}
      </p>
    </Card>
  );
}
