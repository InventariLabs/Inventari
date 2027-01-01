import { useEffect, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { ClipboardList, Plus, SearchX } from "lucide-react";

import {
  EmptyState,
  ListControlBar,
  NativeSelect,
  PHONE_QUERY,
  PageActions,
  Pagination,
  PhoneList,
  PhoneListRow,
  PhoneListTop,
  QueryResult,
  ReadOnlyNotice,
  buttonVariants,
  formatDateInZone,
  formatQuantityLocalized,
  useCanWrite,
  useDebounce,
  useKeysetPaging,
  useMediaQuery,
  useModulePageHeader,
  useQueuedSearchParams,
  type components,
} from "@/module-sdk";

import {
  OrderStateBadge,
  OriginLabel,
  PaymentStateBadge,
} from "../components/OrderStateBadge";
import { UrgentBadge } from "../components/Urgent";
import { useOrders } from "../hooks/useSales";
import { useMoney } from "../lib/money";

type OrderRow = components["schemas"]["OrderRow"];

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
  const isPhone = useMediaQuery(PHONE_QUERY);
  // Past the server's cap only the pager can say "more than".
  const total = orders.data?.total_capped ? undefined : orders.data?.total;
  const searchProps = {
    value: search,
    onChange: setSearch,
    placeholder: t("orders.search"),
    maxLength: 100,
  };
  const statusField = {
    value: status,
    onChange: (event: ChangeEvent<HTMLSelectElement>) =>
      setStatus(event.target.value),
    children: (
      <>
        <option value="">{t("orders.all")}</option>
        {STATUSES.map((value) => (
          <option key={value} value={value}>
            {t(STATUS_KEYS[value])}
          </option>
        ))}
      </>
    ),
  };

  useEffect(() => {
    setHeader({
      title: t("orders.title"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: t("start.newOrder"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              to: "/sales/orders/new",
            },
          ]}
        />
      ) : undefined,
    });
  }, [setHeader, t, canWrite]);

  return (
    <div className="flex flex-col gap-2 md:gap-5">
      <ReadOnlyNotice module="sales" />
      {isPhone ? (
        <PhoneListTop
          search={searchProps}
          sheet={{
            activeCount: status ? 1 : 0,
            onClear: () => setStatus(""),
            children: (
              <NativeSelect label={t("orders.status")} {...statusField} />
            ),
          }}
          summary={
            total === undefined
              ? undefined
              : status
                ? `${t(STATUS_KEYS[status])}: ${total}`
                : t("report.orders", { count: total })
          }
        />
      ) : (
        <ListControlBar
          search={searchProps}
          primaryAction={
            <NativeSelect
              wrapperClassName="w-fit max-w-xs"
              aria-label={t("orders.status")}
              {...statusField}
            />
          }
        />
      )}

      <QueryResult query={orders}>
        {(page) => (
          <div>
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
            ) : isPhone ? (
              <PhoneList>
                {page.items.map((order) => (
                  <OrderPhoneRow key={order.id} order={order} />
                ))}
              </PhoneList>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border bg-surface-card">
                {page.items.map((order) => {
                  const contents = contentsOf(order, t);
                  return (
                    <Link
                      key={order.id}
                      to={`/sales/orders/${order.id}`}
                      className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 text-inherit no-underline -outline-offset-2 last:border-b-0 hover:bg-surface-raised"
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
                        {contents ? (
                          <span className="block text-sm text-on-muted">
                            {contents}
                          </span>
                        ) : null}
                      </div>
                      <span className="flex flex-wrap gap-1.5">
                        <OrderBadges order={order} />
                        <OrderPaymentBadge order={order} />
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
          </div>
        )}
      </QueryResult>
    </div>
  );
}

/** What was ordered, in one run of words. */
function contentsOf(order: OrderRow, t: TFunction): string {
  return (order.lines ?? [])
    .map(
      (line) =>
        `${line.name} × ${formatQuantityLocalized(t, line.quantity, line.unit)}`,
    )
    .join(" · ");
}

function OrderBadges({ order }: { order: OrderRow }) {
  return (
    <>
      {order.urgent ? <UrgentBadge /> : null}
      <OrderStateBadge
        state={order.shipping_state}
        late={order.late}
        fulfillment={order.fulfillment}
      />
    </>
  );
}

/** Whether it is paid, once there is something to pay. */
function OrderPaymentBadge({ order }: { order: OrderRow }) {
  return order.status === "CONFIRMED" || order.status === "CLOSED" ? (
    <PaymentStateBadge state={order.payment_state} />
  ) : null;
}

/** One order in a phone's list. */
function OrderPhoneRow({ order }: { order: OrderRow }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const contents = contentsOf(order, t);
  return (
    <PhoneListRow
      title={order.partner_name ?? order.number}
      to={`/sales/orders/${order.id}`}
      badges={<OrderBadges order={order} />}
      value={money(order.total_gross, order.currency)}
      subValue={<OrderPaymentBadge order={order} />}
    >
      <div className="mt-0.5 text-xs text-on-muted">
        <p>
          {[order.number, order.customer_reference].filter(Boolean).join(" · ")}
          {order.origin !== "typed" ? (
            <>
              {" · "}
              <OriginLabel origin={order.origin} />
            </>
          ) : null}
        </p>
        {order.promised_date ? (
          <p className="text-on-secondary">
            {t("orders.promised", {
              date: formatDateInZone(order.promised_date, undefined),
            })}
          </p>
        ) : null}
        {contents ? <p className="line-clamp-1">{contents}</p> : null}
      </div>
    </PhoneListRow>
  );
}
