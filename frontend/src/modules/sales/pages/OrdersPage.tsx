import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ClipboardList, Plus, SearchX } from "lucide-react";

import {
  EmptyState,
  Input,
  NativeSelect,
  Pagination,
  QueryResult,
  ReadOnlyNotice,
  buttonVariants,
  formatDateInZone,
  formatQuantityLocalized,
  useCanWrite,
  useDebounce,
  useKeysetPaging,
  useModulePageHeader,
  useQueuedSearchParams,
} from "@/module-sdk";

import {
  OrderStateBadge,
  OriginLabel,
  PaymentStateBadge,
} from "../components/OrderStateBadge";
import { SalesTabs } from "../components/SalesTabs";
import { UrgentBadge } from "../components/Urgent";
import { useOrders } from "../hooks/useSales";
import { useMoney } from "../lib/money";

const PAGE_SIZE = 25;
const STATUS_KEYS = {
  OFFER: "orders.statuses.OFFER",
  AWAITING: "orders.statuses.AWAITING",
  CONFIRMED: "orders.statuses.CONFIRMED",
  CLOSED: "orders.statuses.CLOSED",
  CANCELLED: "orders.statuses.CANCELLED",
} as const;
const STATUSES = Object.keys(STATUS_KEYS) as Array<keyof typeof STATUS_KEYS>;

export default function OrdersPage() {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const [search, setSearch] = useState("");
  const [searchParams, writeParams] = useQueuedSearchParams();
  const requestedStatus = searchParams.get("status");
  const status = STATUSES.find((value) => value === requestedStatus) ?? "";
  const setStatus = (value: string) =>
    writeParams((next) => {
      if (value) next.set("status", value);
      else next.delete("status");
    });
  const debounced = useDebounce(search.trim(), 250);
  const paging = useKeysetPaging({ debounced, status });
  const orders = useOrders({
    search: debounced || undefined,
    status: status || undefined,
    limit: PAGE_SIZE,
    cursor: paging.cursor,
  });
  const filtered = Boolean(debounced || status);

  useEffect(() => {
    setHeader({
      title: t("orders.title"),
      actions: canWrite ? (
        <Link
          to="/sales/orders/new"
          className={buttonVariants({ variant: "primary" })}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {t("start.newOrder")}
        </Link>
      ) : undefined,
    });
  }, [setHeader, t, canWrite]);

  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      <ReadOnlyNotice module="sales" />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <Input
            type="search"
            label={t("orders.search")}
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className="w-52">
          <NativeSelect
            label={t("orders.status")}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t("orders.all")}</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(STATUS_KEYS[value])}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <QueryResult query={orders}>
        {(page) => (
          <>
            {page.items.length === 0 ? (
              filtered ? (
                <EmptyState
                  icon={SearchX}
                  title={t("orders.empty")}
                  description={t("orders.emptyHint")}
                />
              ) : (
                <EmptyState
                  icon={ClipboardList}
                  title={t("orders.nothingYet")}
                  description={t("orders.nothingYetHint")}
                  primaryAction={
                    canWrite ? (
                      <Link
                        to="/sales/orders/new"
                        className={buttonVariants({ variant: "outline" })}
                      >
                        {t("start.newOrder")}
                      </Link>
                    ) : undefined
                  }
                />
              )
            ) : (
              <div className="overflow-hidden rounded-xl border border-border bg-surface-card">
                {page.items.map((order) => {
                  const lines = order.lines ?? [];
                  return (
                    <Link
                      key={order.id}
                      to={`/sales/orders/${order.id}`}
                      className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 text-inherit no-underline last:border-b-0 hover:bg-surface-raised"
                    >
                      <div className="min-w-0 flex-[1_1_220px]">
                        <span className="block text-sm font-semibold">
                          {order.partner_name ?? "—"}
                        </span>
                        <span className="block text-sm text-on-muted">
                          {order.number}
                          {order.customer_reference
                            ? ` · ${order.customer_reference}`
                            : ""}
                          {order.origin !== "typed" ? (
                            <>
                              {" "}
                              · <OriginLabel origin={order.origin} />
                            </>
                          ) : (
                            ""
                          )}
                        </span>
                        {order.promised_date ? (
                          <span className="block text-sm text-on-secondary">
                            {t("orders.promised", {
                              date: formatDateInZone(
                                order.promised_date,
                                undefined,
                              ),
                            })}
                          </span>
                        ) : null}
                        {lines.length > 0 ? (
                          <span className="block text-sm text-on-muted">
                            {lines
                              .map(
                                (line) =>
                                  `${line.name} × ${formatQuantityLocalized(t, line.quantity, line.unit)}`,
                              )
                              .join(" · ")}
                          </span>
                        ) : null}
                      </div>
                      <span className="flex flex-wrap gap-1.5">
                        {order.urgent ? <UrgentBadge /> : null}
                        <OrderStateBadge
                          state={order.shipping_state}
                          late={order.late}
                          fulfillment={order.fulfillment}
                        />
                        {order.status === "CONFIRMED" ||
                        order.status === "CLOSED" ? (
                          <PaymentStateBadge state={order.payment_state} />
                        ) : null}
                      </span>
                      <span className="ml-auto shrink-0 text-sm font-semibold tabular-nums">
                        {money(order.total_gross, order.currency)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
            <Pagination
              skip={paging.page * PAGE_SIZE}
              limit={PAGE_SIZE}
              total={page.total}
              totalCapped={page.total_capped}
              keyset={{
                rows: page.items.length,
                hasNext: Boolean(page.next_cursor),
              }}
              onPrev={paging.goPrev}
              onNext={() => paging.goNext(page.next_cursor)}
            />
          </>
        )}
      </QueryResult>
    </div>
  );
}
