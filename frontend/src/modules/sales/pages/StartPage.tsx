import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ClipboardList, ClipboardPaste, Plus } from "lucide-react";

import {
  Badge,
  Card,
  EmptyState,
  NativeSelect,
  QueryResult,
  ReadOnlyNotice,
  buttonVariants,
  formatDateInZone,
  formatDateTime,
  useCanWrite,
  useModulePageHeader,
} from "@/module-sdk";

import type { Start, StartTodo } from "../api/sales";
import { OrderStateBadge } from "../components/OrderStateBadge";
import { PromiseText } from "../components/Promises";
import { SalesTabs } from "../components/SalesTabs";
import { UrgentBadge } from "../components/Urgent";
import { useDraftInputs, useStart } from "../hooks/useSales";
import { useMoney } from "../lib/money";

const FILTER_KEYS = {
  all: "start.filters.all",
  confirm: "start.filters.confirm",
  late: "start.filters.late",
  waiting: "start.filters.waiting",
} as const;
const FILTERS = Object.keys(FILTER_KEYS) as Array<keyof typeof FILTER_KEYS>;
type Filter = keyof typeof FILTER_KEYS;

const TODO_KEYS = {
  late: { title: "todo.late", badge: "todoBadge.late" },
  arrived: { title: "todo.arrived", badge: "todoBadge.arrived" },
  waiting: { title: "todo.waiting", badge: "todoBadge.waiting" },
  changed: { title: "todo.changed", badge: "todoBadge.changed" },
  ready: { title: "todo.ready", badge: "todoBadge.ready" },
  sent_back: { title: "todo.sent_back", badge: "todoBadge.sent_back" },
  invoice_failed: {
    title: "todo.invoice_failed",
    badge: "todoBadge.invoice_failed",
  },
} as const;

function matches(filter: Filter, todo: StartTodo): boolean {
  if (filter === "all") return true;
  if (filter === "confirm") return todo.kind === "confirm";
  if (filter === "late") return todo.kind === "late";
  return ["waiting", "arrived", "changed"].includes(todo.kind);
}

export default function StartPage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const start = useStart();
  const [filter, setFilter] = useState<Filter>("all");
  const inputs = useDraftInputs();
  const canDraft = inputs.text || inputs.photo;

  useEffect(() => {
    setHeader({
      title: t("title"),
      subtitle: t("description"),
      actions: (
        <div className="flex flex-wrap gap-2">
          <Link
            to="/sales/guide"
            className={buttonVariants({ variant: "outline" })}
          >
            {t("start.guide")}
          </Link>
          {canWrite ? (
            <>
              {canDraft ? (
                <Link
                  to="/sales/orders/new?from_message=1"
                  className={buttonVariants({ variant: "outline" })}
                >
                  <ClipboardPaste className="mr-1.5 h-4 w-4" />
                  {t("message.button")}
                </Link>
              ) : null}
              <Link
                to="/sales/import"
                className={buttonVariants({ variant: "outline" })}
              >
                {t("start.import")}
              </Link>
              <Link
                to="/sales/orders/new"
                className={buttonVariants({ variant: "primary" })}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                {t("start.newOrder")}
              </Link>
            </>
          ) : null}
        </div>
      ),
    });
  }, [setHeader, t, canWrite, canDraft]);

  return (
    <div className="flex flex-col gap-5">
      <SalesTabs />
      <ReadOnlyNotice module="sales" />
      <QueryResult query={start}>
        {(data) => (
          <StartBody
            data={data}
            filter={filter}
            onFilter={setFilter}
            canWrite={canWrite}
          />
        )}
      </QueryResult>
    </div>
  );
}

function StartBody({
  data,
  filter,
  onFilter,
  canWrite,
}: {
  data: Start;
  filter: Filter;
  onFilter: (filter: Filter) => void;
  canWrite: boolean;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const toConfirm = data.counts.to_confirm;
  // The tile and the filter exist only while a customer's order waits.
  const shown = filter === "confirm" && !toConfirm ? "all" : filter;
  const todo = data.todo.filter((item) => matches(shown, item));
  // A customer's order is in "To do"; the card below lists the other waiting ones.
  const asked = new Set(
    data.todo.filter((i) => i.kind === "confirm").map((i) => i.order_id),
  );
  const awaiting = data.awaiting_confirmation.filter(
    (row) => !asked.has(row.id),
  );
  const standing = data.standing_problems ?? [];
  const nothingAtAll =
    standing.length === 0 &&
    data.todo.length === 0 &&
    data.owed.length === 0 &&
    data.awaiting_confirmation.length === 0;
  return (
    <>
      <div
        className={`grid grid-cols-2 gap-3 ${toConfirm ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}
      >
        {toConfirm ? (
          <Counter
            label={t("start.toConfirm")}
            value={toConfirm}
            note={t("start.toConfirmNote")}
          />
        ) : null}
        <Counter label={t("start.late")} value={data.counts.late} />
        <Counter label={t("start.ready")} value={data.counts.ready_to_ship} />
        <Counter
          label={t("start.waiting")}
          value={data.counts.waiting_for_goods}
          note={
            data.counts.goods_arrived > 0
              ? t("start.goodsArrived", { arrived: data.counts.goods_arrived })
              : undefined
          }
        />
        <Counter
          label={t("start.owedNow")}
          value={money(data.counts.owed_now, null)}
          note={t("start.owedCustomers", { orders: data.counts.owed_orders })}
        />
      </div>

      {nothingAtAll ? (
        <EmptyState
          icon={ClipboardList}
          title={t("start.nothingYet")}
          description={
            canWrite
              ? t("start.nothingYetHint")
              : t("start.nothingYetHintReadOnly")
          }
        />
      ) : null}

      {standing.length > 0 ? (
        <Card className="p-0">
          <h2 className="px-4 pt-4 text-base font-semibold">
            {t("start.standing")}
          </h2>
          <ul className="m-0 mt-2 list-none p-0">
            {standing.map((row, index) => (
              <li key={index} className="border-t border-border">
                <Link
                  to={`/partners/${row.partner_id}`}
                  className="block px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
                >
                  <span className="block text-sm font-semibold">
                    {row.partner_name ?? "—"}
                  </span>
                  <span className="block text-sm text-on-warning break-words">
                    {row.problem}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {awaiting.length > 0 ? (
        <Card className="p-0">
          <h2 className="px-4 pt-4 text-base font-semibold">
            {t("start.awaiting")}
          </h2>
          <p className="px-4 pb-2 text-sm text-on-muted">
            {t("start.awaitingHint")}
          </p>
          <ul className="m-0 list-none p-0">
            {awaiting.map((row) => (
              <li key={row.id} className="border-t border-border">
                <Link
                  to={`/sales/orders/${row.id}`}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
                >
                  <span className="min-w-0 flex-[1_1_240px]">
                    <span className="block text-sm font-semibold">
                      {row.partner_name ?? "—"}
                    </span>
                    <span className="block text-sm text-on-muted break-words">
                      {row.number}
                      {" · "}
                      {formatDateTime(row.created_at)}
                    </span>
                  </span>
                  <span className="text-sm">
                    {money(row.total_gross, row.currency)}
                  </span>
                  <OrderStateBadge state="awaiting" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {data.todo.length > 0 ? (
        <Card className="p-0">
          <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4">
            <h2 className="text-base font-semibold">
              {t("start.todo")}{" "}
              <span className="text-on-muted">{data.todo.length}</span>
            </h2>
            <div className="w-48">
              <NativeSelect
                label={t("start.filter")}
                value={shown}
                onChange={(event) => onFilter(event.target.value as Filter)}
              >
                {FILTERS.filter(
                  (value) => value !== "confirm" || toConfirm,
                ).map((value) => (
                  <option key={value} value={value}>
                    {t(FILTER_KEYS[value])}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <p className="px-4 pb-2 pt-1 text-sm text-on-muted">
            {t("start.todoHint")}
          </p>
          <ul className="m-0 list-none p-0">
            {todo.map((item) =>
              item.kind === "confirm" ? (
                <ConfirmRow
                  key={`${item.order_id}-confirm`}
                  item={item}
                  canWrite={canWrite}
                />
              ) : (
                <TodoRow
                  key={`${item.order_id}-${item.kind}-${item.document_number}`}
                  item={item}
                  canWrite={canWrite}
                />
              ),
            )}
          </ul>
          {toConfirm ? (
            <p className="m-0 border-t border-border px-4 py-3 text-sm text-on-muted">
              {t("start.confirmHint")}
            </p>
          ) : null}
        </Card>
      ) : null}

      {data.owed.length > 0 ? (
        <Card className="p-0">
          <h2 className="px-4 pt-4 text-base font-semibold">
            {t("start.owedTitle")}
          </h2>
          <p className="px-4 pb-2 text-sm text-on-muted">
            {t("start.owedHint")}
          </p>
          <ul className="m-0 list-none p-0">
            {data.owed.map((row) => (
              <li key={row.order_id} className="border-t border-border">
                <Link
                  to={`/sales/orders/${row.order_id}`}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">
                      {row.partner_name ?? "—"}
                    </span>
                    <span className="block text-sm text-on-muted break-words">
                      {row.number}
                      {row.due_on
                        ? ` · ${t("start.dueOn", { date: formatDateInZone(row.due_on, undefined) })}`
                        : ""}
                    </span>
                  </span>
                  <span className="text-sm font-semibold tabular-nums">
                    {money(row.owed_now, row.currency)}
                  </span>
                  {canWrite && (
                    <span className="text-sm text-on-secondary">
                      {t("start.recordPayment")}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

function Counter({
  label,
  value,
  note,
}: {
  label: string;
  value: number | string;
  note?: string;
}) {
  return (
    <Card className="p-4">
      <p className="m-0 text-sm text-on-muted">{label}</p>
      <p className="m-0 mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="m-0 mt-0.5 text-sm text-on-muted">{note}</p> : null}
    </Card>
  );
}

function TodoRow({ item, canWrite }: { item: StartTodo; canWrite: boolean }) {
  const { t } = useTranslation("sales");
  const kind = Object.hasOwn(TODO_KEYS, item.kind)
    ? (item.kind as keyof typeof TODO_KEYS)
    : "ready";
  const title =
    kind === "arrived" && !canWrite
      ? t("todo.arrivedReadOnly", { who: item.partner_name ?? "—" })
      : t(TODO_KEYS[kind].title, { who: item.partner_name ?? "—" });
  const badge = t(TODO_KEYS[kind].badge);
  return (
    <li className="border-t border-border">
      <Link
        to={`/sales/orders/${item.order_id}`}
        className="flex flex-wrap items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
      >
        <span className="min-w-0 flex-[1_1_240px]">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block text-sm text-on-muted break-words">
            {item.number}
            {item.document_number ? ` · ${item.document_number}` : ""}
            {item.promised_date
              ? ` · ${t("start.promised", { date: formatDateInZone(item.promised_date, undefined) })}`
              : ""}
          </span>
          {(item.promises ?? []).map((promise) => (
            <PromiseText key={promise.id} promise={promise} />
          ))}
        </span>
        {item.urgent ? <UrgentBadge /> : null}
        <Badge
          variant={
            kind === "late" || kind === "invoice_failed"
              ? "danger"
              : kind === "changed"
                ? "warning"
                : "info"
          }
        >
          {badge}
        </Badge>
      </Link>
    </li>
  );
}

/** An order a customer sent: the day they want it and what there is less of. */
function ConfirmRow({
  item,
  canWrite,
}: {
  item: StartTodo;
  canWrite: boolean;
}) {
  const { t } = useTranslation("sales");
  const who = item.partner_name ?? "—";
  const count = item.line_count ?? 0;
  return (
    <li className="border-t border-border">
      <Link
        to={`/sales/orders/${item.order_id}`}
        className="flex flex-wrap items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
      >
        <span className="min-w-0 flex-[1_1_240px]">
          <span className="block text-sm font-semibold">
            {canWrite
              ? t("start.confirmFrom", { who, count })
              : t("start.confirmFromReadOnly", { who, count })}
          </span>
          <span className="block text-sm text-on-muted break-words">
            {[
              item.number,
              formatDateTime(item.received_at),
              item.wanted_date
                ? t("start.wants", {
                    date: formatDateInZone(item.wanted_date, undefined),
                  })
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {(item.short_lines ?? []).map((product, index) => (
            <span key={index} className="block text-sm text-on-warning">
              {t("start.lessThanAsked", { product })}
            </span>
          ))}
        </span>
        {item.urgent ? <UrgentBadge /> : null}
        <Badge variant="warning">{t("todoBadge.confirm")}</Badge>
        {canWrite ? (
          <span className="text-sm text-on-secondary">
            {t("start.checkAndConfirm")}
          </span>
        ) : null}
      </Link>
    </li>
  );
}
